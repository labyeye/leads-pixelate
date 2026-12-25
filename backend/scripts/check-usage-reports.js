// Checks the CRM usage reports without a database: node scripts/check-usage-reports.js
const assert = require("assert");
const { compute, planOf, place } = require("../utils/adoption");
const { summarise, lastMonths } = require("../utils/featureUsage");
const { segments } = require("../utils/overview");

// Weekly active users and retention
const WEEK = 7 * 86400000;
const end = Date.UTC(2026, 11, 25);
const ago = (w) => new Date(end - w * WEEK);
const companies = [{ id: "a", name: "A", createdAt: ago(20) }, { id: "b", name: "B", createdAt: ago(0.5) }];
const row = (user, company, week) => ({ user, company, week, last: ago(week + 0.5) });
const rows = [row("1", "a", 0), row("1", "a", 1), row("2", "a", 1), row("3", "b", 0), row("9", "deleted", 0)];
const r = compute({ companies, rows, end, trackedSince: ago(2.5) });
const [prev, now] = r.weeks.slice(-2);
assert.deepStrictEqual([now.clients, now.wau, now.retention], [2, 2, 50]);
assert.deepStrictEqual([prev.clients, prev.wau, prev.retention], [1, 2, null]);
assert.strictEqual(compute({ companies, rows: [], end }).weeks[11].wau, null);
assert.strictEqual(place("  west  BENGAL "), "West Bengal");

// Plans: only a paid invoice makes an account "paid"
const paid = { invoices: [{ status: "paid", amount: 299900 }] };
assert.deepStrictEqual(
  [planOf("growth", paid), planOf("growth", { invoices: [{ status: "created", amount: 5 }] }), planOf("growth"), planOf("trial"), planOf(undefined)],
  ["paid", "free", "free", "trial", "trial"],
);

// Monthly status
const mid = Date.parse("2026-12-15T12:00:00+05:30");
const months = lastMonths(mid);
assert.deepStrictEqual([months.length, months[0], months[11]], [12, "2026-01", "2026-12"]);
const at = (n) => Array.from({ length: 12 }, (_, k) => (k === 11 ? n : 0));
const clients = ["proper", "few", "single", "onlyAuto", "idle"].map((id) => ({ id, createdAt: "2025-01-01" }));
const counts = new Map([
  ["proper", { followUps: at(20), quotations: at(1) }],
  ["few", { followUps: at(4), quotations: at(1) }],
  ["single", { followUps: at(20) }],
  ["onlyAuto", { capture: at(300), whatsappAuto: at(300) }], // leads arrive, nobody works on them
]);
const days = new Map([["proper", at(5)], ["few", at(4)], ["single", at(9)]]);
assert.deepStrictEqual(summarise(clients, { months, counts, days }, mid).map((c) => c.status[11]), [3, 2, 2, 1, 1]);

// Who to contact
const c = (id, plan, last, used, status) => ({ id, name: id, plan, employees: 5, lastUsed: last == null ? null : new Date(end - last * 86400000), used, status });
const { lists } = segments([
  c("quiet", "paid", 20, [3, 3], [3, 3]), c("never", "trial", null, [0, 0], [1, 1]), c("up", "trial", 1, [2, 3], [2, 3]),
  c("one", "paid", 1, [1, 1], [2, 2]), c("happy", "paid", 0, [4, 0], [3, 1]), c("middling", "paid", 1, [2, 2], [2, 2]),
], end);
assert.deepStrictEqual(Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.map((x) => x.id)])),
  { quiet: ["quiet"], notStarted: ["never"], upgrade: ["up"], oneFeature: ["one"], happy: ["happy"] });
console.log("usage reports ok");
process.exit(0);
