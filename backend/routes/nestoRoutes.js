const express = require("express");
const asyncHandler = require("express-async-handler");
const Lead = require("../models/Lead");
const Tenant = require("../models/Tenant");
const { checkPermission } = require("../middleware/checkPermission");
const escapeRegex = require("../utils/escapeRegex");
const { leadScope, seesOwnOnly } = require("../utils/leadAccess");
const { mount, fail } = require("../utils/nestoConnect");

// Read-only data for Nesto. Only the fields listed here leave NestLeads.
// Access follows the company's own permission settings, and leadScope limits sales staff to their own leads.
const router = express.Router();
const MAX_ROWS = 50;

mount(router, async (user, res) => {
  // Without a tenant, NestLeads does not filter data by company, so such an account may not connect.
  const tenant =
    user.tenantId &&
    (await Tenant.findById(user.tenantId).select("name status planExpiresAt").lean());
  if (!tenant) fail(res, 403, "This account has no company in NestLeads.");
  if (tenant.status !== "active" || (tenant.planExpiresAt && tenant.planExpiresAt < new Date()))
    fail(res, 403, "The NestLeads plan of this company is not active.");
  return { name: user.name, role: user.role, company: tenant.name };
});

const text = (v) => (typeof v === "string" ? v.trim().slice(0, 80) : "");
const day = (d) => (d ? new Date(+new Date(d) + 5.5 * 3600000).toISOString().slice(0, 10) : null);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Whole Indian days, from the start of `from` to the end of `to`.
function between(res, from, to) {
  const $gte = new Date(`${from}T00:00:00.000+05:30`);
  const $lte = new Date(`${to}T23:59:59.999+05:30`);
  if (!DATE.test(from) || !DATE.test(to) || isNaN($gte) || isNaN($lte) || $gte > $lte)
    fail(res, 400, "Dates must be YYYY-MM-DD, with the start before the end.");
  return { $gte, $lte };
}
const FIELDS = "name company phone status source followUpDate assignedTo createdAt";
const view = (l) => ({
  name: l.name,
  company: l.company,
  phone: l.phone,
  stage: l.status,
  source: l.source,
  created: day(l.createdAt),
  followUp: day(l.followUpDate),
  assignedTo: l.assignedTo?.name || "",
});
const scopeOf = (req) => (seesOwnOnly(req.user) ? "own leads" : "company");

async function list(req, res, filter, sort) {
  const [total, rows] = await Promise.all([
    Lead.countDocuments(filter),
    Lead.find(filter).select(FIELDS).populate("assignedTo", "name").sort(sort).limit(MAX_ROWS).lean(),
  ]);
  res.json({ success: true, data: { scope: scopeOf(req), total, leads: rows.map(view) } });
}

router.get(
  "/leads",
  checkPermission("Leads", "read"),
  asyncHandler(async (req, res) => {
    const [search, status, source, from, to] = ["search", "status", "source", "from", "to"].map((k) => text(req.query[k]));
    const like = new RegExp(escapeRegex(search), "i");
    const exact = (v) => new RegExp(`^${escapeRegex(v)}$`, "i");
    await list(
      req,
      res,
      {
        ...leadScope(req),
        ...(search && { $or: [{ name: like }, { company: like }, { phone: like }] }),
        ...(status && { status: exact(status) }),
        ...(source && { source: exact(source) }),
        ...((from || to) && { createdAt: between(res, from || "2000-01-01", to || "2100-01-01") }),
      },
      { createdAt: -1 },
    );
  }),
);

router.get(
  "/summary",
  checkPermission("Leads", "read"),
  asyncHandler(async (req, res) => {
    const [from, to] = [text(req.query.from), text(req.query.to)];
    const range = between(res, from, to);
    const scope = leadScope(req);
    const created = { ...scope, createdAt: range };
    const countBy = async (field) =>
      Object.fromEntries(
        (await Lead.aggregate([{ $match: created }, { $group: { _id: `$${field}`, n: { $sum: 1 } } }, { $sort: { n: -1 } }])).map((r) => [r._id, r.n]),
      );
    const [came, won, cameAndWon, byStage, bySource] = await Promise.all([
      Lead.countDocuments(created),
      // Moves to WON in this period, each lead once. Not updatedAt: editing an old won lead would count it again.
      Lead.countDocuments({ ...scope, status: "WON", statusHistory: { $elemMatch: { status: "WON", timestamp: range } } }),
      Lead.countDocuments({ ...created, status: "WON" }),
      countBy("status"),
      countBy("source"),
    ]);
    res.json({
      success: true,
      data: { from, to, scope: scopeOf(req), leads_came: came, leads_won_in_period: won, leads_that_came_and_are_won: cameAndWon, came_by_stage: byStage, came_by_source: bySource },
    });
  }),
);

router.get(
  "/followups",
  checkPermission("Follow-ups", "read"),
  asyncHandler(async (req, res) => {
    const date = text(req.query.date);
    await list(req, res, { ...leadScope(req), followUpDate: between(res, date, date), status: { $nin: ["WON", "DROP"] } }, { followUpDate: 1 });
  }),
);

module.exports = router;
