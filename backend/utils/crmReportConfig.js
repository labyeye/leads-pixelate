// Nest Leads side of the CRM reports (utils/usageInsights.js).
const Tenant = require("../models/Tenant");
const User = require("../models/User");
const Subscription = require("../models/Subscription");

// "free" = a plan that was switched on without an online payment, for example by us from the CRM.
const accounts = async () => {
  const [tenants, subs] = await Promise.all([
    Tenant.find().select("name plan customPlanName planExpiresAt status limits.teamMembers createdAt ownerUser").populate("ownerUser", "name email phone lastLogin address.city address.state").lean(),
    Subscription.find().select("tenant invoices.status invoices.amount").lean(),
  ]);
  const paid = new Set(subs.filter((s) => s.invoices?.some((i) => i.status === "paid" && i.amount > 0)).map((s) => String(s.tenant)));
  return tenants.map((t) => ({
    id: String(t._id),
    name: t.name,
    createdAt: t.createdAt,
    email: t.ownerUser?.email,
    phone: t.ownerUser?.phone,
    contact: t.ownerUser?.name,
    adminLastLogin: t.ownerUser?.lastLogin,
    city: t.ownerUser?.address?.city,
    state: t.ownerUser?.address?.state,
    industry: undefined,
    status: t.status,
    planName: t.customPlanName || t.plan,
    planStatus: t.status,
    plan: !t.plan || t.plan === "trial" ? "trial" : paid.has(String(t._id)) ? "paid" : "free",
    renewal: t.planExpiresAt,
    seats: t.limits?.teamMembers,
  }));
};

module.exports = {
  User,
  orgField: "tenantId",
  main: { step: "Added leads", model: require("../models/Lead") },
  accounts,
};
