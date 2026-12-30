// node scripts/check-plan-limits.js: plan limits and lead indexes. No DB, no network.
const assert = require("assert");
const Tenant = require("../models/Tenant");
const Lead = require("../models/Lead");
const User = require("../models/User");
const { limitsOf, needLeadRoom, needSeat } = require("../utils/planLimits");

let tenant, leads, users;
Tenant.findById = () => ({ select: () => ({ lean: async () => tenant }) });
Lead.countDocuments = async () => leads;
User.countDocuments = async () => users;
const run = async (fn, ...args) => {
  const res = { status: (c) => (res.code = c) };
  await fn({ user: { tenantId: "t" } }, res, ...args).catch((e) => (res.message = e.message));
  return res;
};

(async () => {
  tenant = { plan: "trial", limits: { leadsPerMonth: 100, teamMembers: 2 } };
  leads = 99;
  assert.strictEqual((await run(needLeadRoom)).code, undefined, "the 100th lead fits");
  assert.strictEqual((await run(needLeadRoom, 2)).code, 403, "an import over the limit is refused whole");
  leads = 100;
  assert.match((await run(needLeadRoom)).message, /100 leads a month and 0 are left/);
  users = 1;
  assert.strictEqual((await run(needSeat)).code, undefined);
  users = 2;
  assert.strictEqual((await run(needSeat)).code, 403);

  // Paid plan whose tenant still has the trial numbers, and a tenant given more by the CRM team.
  assert.strictEqual(limitsOf({ plan: "growth", limits: { leadsPerMonth: 100, teamMembers: 2 } }).teamMembers, 50);
  assert.strictEqual(limitsOf({ plan: "starter", limits: { leadsPerMonth: 9000 } }).leadsPerMonth, 9000);
  tenant = null;
  assert.strictEqual((await run(needSeat)).code, undefined, "accounts without a tenant have no plan");

  // tenantId + sparse would refuse a tenant's second lead that has no outside id.
  for (const [key, o] of Lead.schema.indexes())
    if (o.unique && key.tenantId) assert.ok(o.partialFilterExpression && !o.sparse, `${JSON.stringify(key)} must be partial`);
  console.log("check-plan-limits: all checks passed");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
