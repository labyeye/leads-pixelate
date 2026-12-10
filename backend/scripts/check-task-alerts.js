// node scripts/check-task-alerts.js : pure-logic check for task alerts (no DB, no network).
const assert = require("assert");
const s = require("../services/taskAlertService");

// templates: unknown/empty vars become "-", HTML is escaped, only http(s) URLs become links
assert.strictEqual(s.fillVars("Hi {{a}} {{b}} {{c}}", { a: "X", b: "" }), "Hi X - -");
const html = s.toHtml('<img src=x onerror=1> https://ex.com/a?b=1\nline2', "Acme");
assert(!html.includes("<img"), "html must be escaped");
assert(html.includes('<a href="https://ex.com/a?b=1"'), "url becomes link");
assert(!s.toHtml("javascript:alert(1)").includes("<a "), "non-http text is not linked");

// conditions are ANDed
const task = {
  priority: "high", status: "todo", tags: ["Urgent", "web"], client: "c1", attachments: [{}],
  assignees: [{ _id: "u1" }, { _id: "u2" }],
  checklist: [{ done: true }, { done: false }],
};
const m = (conds) => s.matchesConditions(conds, task);
assert(m([]));
assert(m([{ field: "priority", op: "is", value: "high" }]));
assert(!m([{ field: "priority", op: "is_not", value: "high" }]));
assert(m([{ field: "status", op: "in", value: "todo,review" }]));
assert(m([{ field: "assignee", op: "is", value: "u2" }]));
assert(m([{ field: "tag", op: "is", value: "urgent" }]), "tags compare case-insensitively");
assert(m([{ field: "has_client", op: "is", value: true }, { field: "checklist_done", op: "gte", value: 50 }]));
assert(!m([{ field: "has_attachments", op: "is", value: "false" }]));

// time triggers: due_soon only inside the window, overdue only after, daily repeat changes key by day
const due = new Date("2026-12-10T10:00:00Z");
const soon = { trigger: "due_soon", offsetMinutes: 60 };
assert.strictEqual(s.dueKey(soon, due, new Date("2026-12-10T08:59:00Z")), null);
assert(s.dueKey(soon, due, new Date("2026-12-10T09:30:00Z")));
assert.strictEqual(s.dueKey(soon, due, new Date("2026-12-10T10:01:00Z")), null);
const once = { trigger: "overdue", repeat: "once" };
const daily = { trigger: "overdue", repeat: "daily" };
const d1 = new Date("2026-12-11T05:00:00Z"), d2 = new Date("2026-12-12T05:00:00Z");
assert.strictEqual(s.dueKey(once, due, d1), s.dueKey(once, due, d2));
assert.notStrictEqual(s.dueKey(daily, due, d1), s.dueKey(daily, due, d2));
assert.strictEqual(s.dueKey(once, due, new Date("2026-12-10T09:00:00Z")), null);

// recipients dedupe by email / last 10 digits and only include ticked groups
const t = {
  assignees: [{ name: "A", email: "a@x.com", phone: "+91 98765 43210" }],
  createdBy: { name: "B", email: "A@x.com", phone: "9876543210" },
  client: { name: "C", email: "c@x.com", phone: "9000000000" },
};
const r = s.resolveRecipients(t, { assignees: true, creator: true, client: false, custom: ["z@x.com", "9111111111", "junk"] });
assert.deepStrictEqual(r.emails.map((e) => e.email.toLowerCase()).sort(), ["a@x.com", "z@x.com"]);
assert.strictEqual(r.phones.length, 2);
console.log("task alerts: all checks passed");
