const Tenant = require("../models/Tenant");
const Lead = require("../models/Lead");
const User = require("../models/User");
const { PLAN_LIMITS } = require("../models/Subscription");

// The plan's limits, or the tenant's own when the CRM team gave them more.
function limitsOf(tenant) {
  const plan = PLAN_LIMITS[tenant.plan] || PLAN_LIMITS.trial;
  return {
    ...plan,
    leadsPerMonth: Math.max(plan.leadsPerMonth, tenant.limits?.leadsPerMonth || 0),
    teamMembers: Math.max(plan.teamMembers, tenant.limits?.teamMembers || 0),
  };
}

const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

async function room(tenantId, key, count) {
  const tenant = tenantId && (await Tenant.findById(tenantId).select("plan limits").lean());
  if (!tenant) return { left: Infinity };
  const limit = limitsOf(tenant)[key];
  return { limit, left: Math.max(0, limit - (await count())) };
}
const refuse = (res, message) => {
  res.status(403);
  throw new Error(message);
};

// For leads people add themselves. Leads that arrive from IndiaMART, Facebook, WhatsApp and so on are counted but
// never refused: the customer paid for that enquiry and it would be lost.
async function needLeadRoom(req, res, adding = 1) {
  const { tenantId } = req.user;
  const { left, limit } = await room(tenantId, "leadsPerMonth", () =>
    Lead.countDocuments({ tenantId, createdAt: { $gte: monthStart() } }),
  );
  if (adding > left)
    refuse(res, `Your plan includes ${limit} leads a month and ${left} are left. Upgrade the plan in Billing to add ${adding === 1 ? "this lead" : `these ${adding} leads`}.`);
}

async function needSeat(req, res) {
  const { tenantId } = req.user;
  const { left, limit } = await room(tenantId, "teamMembers", () => User.countDocuments({ tenantId, status: "active" }));
  if (left < 1) refuse(res, `Your plan includes ${limit} active team members. Upgrade the plan in Billing or deactivate someone first.`);
}

module.exports = { limitsOf, needLeadRoom, needSeat };
