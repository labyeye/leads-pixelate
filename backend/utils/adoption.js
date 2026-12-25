// Product usage & adoption for the CRM dashboard: clients, weekly active users (WAU) and retention, week by week.
//   GET /api/crm/adoption/overview  -> utils/overview.js (totals to show, and who to contact)
//   GET /api/crm/adoption/features  -> utils/featureUsage.js (12 months of accounts and feature use)
//   GET /api/crm/adoption?platform=all|web|app&plan=all|paid|free|trial&location=<state>&company=<id>&end=YYYY-MM-DD
// Week 0 is the 7 days ending at `end` (default now); older weeks are the 7-day blocks before it.
// Active user = a logged-in person who opened at least one page/screen that week (UsageEvent, kept 90 days).
// Retention = of the people active the week before, the share who came back this week.
const express = require("express");
const mongoose = require("mongoose");
const Subscription = require("../models/Subscription");
const Tenant = require("../models/Tenant");
const User = require("../models/User");
const { headcount } = require("./teamActivity");

const WEEK = 7 * 86400000;
const WEEKS = 12;

// "free" = a plan that was switched on without an online payment, for example by us from the CRM.
const planOf = (plan, sub) =>
  !plan || plan === "trial" ? "trial" : sub?.invoices?.some((i) => i.status === "paid" && i.amount > 0) ? "paid" : "free";
const place = (v) =>
  String(v || "").trim().replace(/\s+/g, " ").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

// Pure, so it can be checked without a database.
// companies: [{ id, name, createdAt, ... }], rows: [{ user, company, week, last, platforms }], trackedSince: first event ever.
const compute = ({ companies, rows, end, trackedSince, company }) => {
  const known = new Map(companies.map((c) => [c.id, { ...c, last: null, on: { app: Array(WEEKS + 1).fill(0), web: Array(WEEKS + 1).fill(0) }, weeks: Array.from({ length: WEEKS + 1 }, () => new Set()) }]));
  for (const r of rows) {
    const c = known.get(r.company);
    if (!c || r.week < 0 || r.week > WEEKS) continue;
    c.weeks[r.week].add(r.user);
    for (const p of r.platforms || []) c.on[p][r.week]++;
    if (!c.last || r.last > c.last) c.last = r.last;
  }
  const all = [...known.values()];
  const back = (c, w) => [...c.weeks[w]].filter((u) => c.weeks[w + 1].has(u)).length;
  const chosen = company ? all.filter((c) => c.id === company) : all;
  const sum = (f) => chosen.reduce((n, c) => n + f(c), 0);
  // A week only counts when tracking already covered all of it; otherwise it would read as a false dip.
  const covered = (w) => !!trackedSince && end - (w + 1) * WEEK >= +trackedSince;

  const weeks = [];
  for (let w = WEEKS - 1; w >= 0; w--) {
    const at = end - w * WEEK;
    const tracked = covered(w) || (w === 0 && trackedSince);
    weeks.push({
      end: new Date(at),
      clients: chosen.filter((c) => +new Date(c.createdAt) <= at).length,
      wau: tracked ? sum((c) => c.weeks[w].size) : null,
      app: tracked ? sum((c) => c.on.app[w]) : null, // someone on both counts in both
      web: tracked ? sum((c) => c.on.web[w]) : null,
      retention: covered(w + 1) ? pct(sum((c) => back(c, w)), sum((c) => c.weeks[w + 1].size)) : null,
    });
  }
  const customers = all
    .map(({ weeks: k, last, on, ...c }) => {
      const retained = [...k[0]].filter((u) => k[1].has(u)).length;
      return { ...c, wau: k[0].size, prevWau: k[1].size, retained, retention: pct(retained, k[1].size), lastActive: last };
    })
    .sort((a, b) => b.wau - a.wau || a.name.localeCompare(b.name));
  return { weeks, customers };
};

// Midnight-to-midnight in India: `end` is the last moment of the picked day, never in the future.
const endOf = (v) => {
  const now = Date.now();
  const picked = /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? Date.parse(`${v}T23:59:59.999+05:30`) : NaN;
  return Math.min(picked || now, now);
};

// Every organisation that existed at `end`, with its plan, location and number of people.
const clientList = async (end) => {
  const [tenants, subs, regions, heads] = await Promise.all([
    Tenant.find({ createdAt: { $lte: new Date(end) } }).select("name plan createdAt ownerUser").populate("ownerUser", "email phone address.state").lean(),
    Subscription.find().select("tenant invoices.status invoices.amount").lean(),
    // Where the owner has no state on file, fall back to where the people mostly connect from (IP based).
    mongoose.model("UsageEvent").aggregate([
      { $match: { type: "page", platform: { $in: ["web", "app"] }, ts: { $gt: new Date(end - (WEEKS + 1) * WEEK), $lte: new Date(end) }, region: { $ne: null }, tenantId: { $ne: null } } },
      { $group: { _id: { company: "$tenantId", region: "$region" }, n: { $sum: 1 } } },
      { $sort: { n: 1 } }, // the last write below is the most common region
    ]),
    headcount(),
  ]);
  const subOf = new Map(subs.map((s) => [String(s.tenant), s]));
  const regionOf = new Map(regions.map((r) => [r._id.company, r._id.region]));
  return tenants.map((t) => {
    const id = String(t._id);
    return {
      id,
      name: t.name,
      createdAt: t.createdAt,
      email: t.ownerUser?.email,
      phone: t.ownerUser?.phone,
      plan: planOf(t.plan, subOf.get(id)),
      location: place(t.ownerUser?.address?.state || regionOf.get(id)) || "Unknown",
      employees: heads.get(id) || 0,
    };
  });
};
const matching = (q) => (c) =>
  (!q.plan || q.plan === "all" || c.plan === q.plan) && (!q.location || c.location === q.location);
const places = (clients) => [...new Set(clients.map((c) => c.location))].sort();

const load = async (q) => {
  const end = endOf(q.end);
  const Event = mongoose.model("UsageEvent"); // registered by utils/telemetry.js
  const seen = {
    platform: ["web", "app"].includes(q.platform) ? q.platform : { $in: ["web", "app"] },
    type: "page",
    userId: { $ne: null },
  };
  const [every, users, first, groups] = await Promise.all([
    clientList(end),
    User.find({ tenantId: { $ne: null } }).select("tenantId").lean(),
    Event.findOne(seen).sort({ ts: 1 }).select("ts").lean(),
    Event.aggregate([
      { $match: { ...seen, ts: { $gt: new Date(end - (WEEKS + 1) * WEEK), $lte: new Date(end) } } },
      {
        $group: {
          _id: { user: "$userId", week: { $floor: { $divide: [{ $subtract: [new Date(end), "$ts"] }, WEEK] } } },
          last: { $max: "$ts" },
          platforms: { $addToSet: "$platform" },
        },
      },
    ]),
  ]);
  const companyOf = new Map(users.map((u) => [String(u._id), String(u.tenantId)]));
  return {
    ...compute({
      companies: every.filter(matching(q)),
      rows: groups.map((g) => ({ user: g._id.user, week: g._id.week, last: g.last, platforms: g.platforms, company: companyOf.get(g._id.user) })),
      end,
      trackedSince: first?.ts,
      company: q.company,
    }),
    trackedSince: first?.ts || null,
    locations: places(every),
    generatedAt: new Date(),
  };
};

// Mounted behind the x-api-key guard in server.js.
const router = express.Router();
const answer = (fn) => async (req, res) => {
  try {
    const q = Object.fromEntries(Object.entries(req.query).filter(([, v]) => typeof v === "string"));
    res.json({ success: true, ...(await fn(q)) });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};
router.get("/", answer(load));
router.get("/features", answer(async (q) => {
  const { usageByMonth, summarise, FEATURES } = require("./featureUsage");
  const end = endOf(q.end);
  const [every, usage] = await Promise.all([clientList(end), usageByMonth(end)]);
  return {
    months: usage.months,
    features: FEATURES.map(({ key, label, unit, auto }) => ({ key, label, unit, auto })),
    clients: summarise(every.filter(matching(q)), usage, end),
    locations: places(every),
    generatedAt: new Date(),
  };
}));
router.get("/overview", answer(async () => {
  const { usageByMonth, summarise } = require("./featureUsage");
  const { totals, segments } = require("./overview");
  const end = Date.now();
  const [every, usage, sums] = await Promise.all([clientList(end), usageByMonth(end), totals()]);
  return { ...segments(summarise(every, usage, end), end), ...sums, months: usage.months, generatedAt: new Date() };
}));

module.exports = { router, compute, planOf, place };
