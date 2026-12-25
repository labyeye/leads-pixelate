// Run: node scripts/check-social-growth.js  (no database needed)
const assert = require("node:assert");
const { buildGrowth, lastMonths } = require("../services/socialGrowthService");

assert.deepEqual(lastMonths(3, new Date("2026-01-15T00:00:00Z")), ["2025-11", "2025-12", "2026-01"]);
// 31 Jan 20:00 UTC is already February in India.
assert.deepEqual(lastMonths(1, new Date("2026-01-31T20:00:00Z")), ["2026-02"]);

const months = ["2026-01", "2026-02", "2026-03"];
const accounts = [
  { _id: "a", platform: "facebook", accountName: "Page" },
  { _id: "b", platform: "instagram", accountName: "@ig" },
  { _id: "c", platform: "linkedin", accountName: "Org" },
];
const snaps = [
  { accountId: "a", date: "2025-12-31", followers: 100 },
  { accountId: "a", date: "2026-01-31", followers: 120 },
  { accountId: "b", date: "2026-02-10", followers: 1000 },
  { accountId: "b", date: "2026-02-28", followers: 1010 },
  { accountId: "a", date: "2026-03-05", followers: 115 },
];
const post = (o) => ({ status: "POSTED", postedAt: "2026-02-05T10:00:00Z", engagement: { likes: 5, reach: 50 }, ...o });
const g = buildGrowth({
  accounts,
  snaps,
  months,
  posts: [
    post({ accountIds: ["a", "b"], platforms: ["facebook", "instagram"] }),
    post({ accountIds: ["a", "b"], platforms: ["facebook", "instagram"], status: "PARTIALLY_POSTED", instagramPostId: "x" }),
    post({ accountIds: [], platforms: ["facebook"] }),
  ],
});
const col = (rows, k) => rows.map((r) => r[k]);
const [a, b, c] = g.accounts;
assert.deepEqual(col(a.months, "followers"), [120, 120, 115]);
assert.deepEqual(col(a.months, "gained"), [20, null, -5]);
assert.deepEqual(col(b.months, "followers"), [null, 1010, 1010]);
assert.deepEqual(col(b.months, "gained"), [null, 10, null]); // connecting 1000 followers is not growth
assert.deepEqual(col(c.months, "followers"), [null, null, null]);
assert.deepEqual(col(a.months, "posts"), [0, 2, 0]);
assert.deepEqual(col(b.months, "posts"), [0, 2, 0]);
assert.deepEqual(col(g.total, "posts"), [0, 3, 0]);
assert.deepEqual(col(g.total, "gained"), [20, 10, -5]);
assert.deepEqual(col(g.total, "engagement"), [0, 15, 0]);
console.log("social growth: ok");
process.exit(0);
