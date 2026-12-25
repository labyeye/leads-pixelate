// Per organisation: how many people worked on a lead since `since`. Shown on the CRM's live metrics page.
// `employees` / `marked` / `lastMarked` are the field names that page shares between products.
const Lead = require("../models/Lead");
const Tenant = require("../models/Tenant");
const User = require("../models/User");
const { touches } = require("./featureUsage");

// The people of an organisation: every active login, the owner included.
const headcount = async () => {
  const rows = await User.aggregate([
    { $match: { tenantId: { $ne: null }, status: { $ne: "inactive" } } },
    { $group: { _id: "$tenantId", n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
};

const collect = async (since) => {
  const range = { $gte: since, $lte: new Date() };
  const [tenants, heads, work, fresh] = await Promise.all([
    Tenant.find().select("name status ownerUser").populate("ownerUser", "name email lastLogin").lean(),
    headcount(),
    Lead.aggregate([...touches(range), { $group: { _id: "$tenantId", people: { $addToSet: "$by" }, last: { $max: "$at" } } }]),
    Lead.aggregate([{ $match: { tenantId: { $ne: null }, createdAt: range } }, { $group: { _id: "$tenantId", n: { $sum: 1 } } }]),
  ]);
  const workOf = new Map(work.map((w) => [String(w._id), w]));
  const freshOf = new Map(fresh.map((f) => [String(f._id), f.n]));
  return tenants
    .map((t) => {
      const id = String(t._id);
      const w = workOf.get(id);
      return {
        id,
        company: t.name,
        status: t.status,
        superAdmin: t.ownerUser?.name,
        email: t.ownerUser?.email,
        adminLastLogin: t.ownerUser?.lastLogin,
        employees: heads.get(id) || 0,
        marked: w?.people.length || 0,
        lastMarked: w?.last || null,
        newLeads: freshOf.get(id) || 0,
      };
    })
    .sort((a, b) => b.marked - a.marked || b.newLeads - a.newLeads || b.employees - a.employees);
};

// The page asks again every 30 seconds, for web and for app: reuse the answer for a minute per window length.
const cache = new Map(); // window in minutes -> [promise, expiresAt]
const teamActivity = (since) => {
  const key = Math.round((Date.now() - since) / 60000);
  const hit = cache.get(key);
  if (hit && hit[1] > Date.now()) return hit[0];
  if (cache.size > 20) cache.clear();
  const p = collect(since);
  cache.set(key, [p, Date.now() + 60000]);
  p.catch(() => cache.delete(key));
  return p;
};

module.exports = { teamActivity, headcount };
