// The one-look summary for the CRM: totals that can be shown to anyone, and lists of clients worth contacting now.
const CallLog = require("../models/CallLog");
const Lead = require("../models/Lead");
const Quotation = require("../models/Quotation");
const User = require("../models/User");
const WhatsappMessage = require("../models/WhatsappMessage");
const { touches } = require("./featureUsage");

const DAY = 86400000;
const QUIET_DAYS = 14;

// Pure, so it can be checked without a database. `clients` comes from featureUsage.summarise.
// Each client lands in at most one list, the most urgent first.
const segments = (clients, end) => {
  const lists = { quiet: [], notStarted: [], upgrade: [], oneFeature: [], happy: [] };
  for (const c of clients) {
    const idle = c.lastUsed ? (end - +new Date(c.lastUsed)) / DAY : Infinity;
    const [before, now] = c.used.slice(-2);
    const proper = c.status.slice(-2).includes(3);
    const list = !c.lastUsed ? "notStarted"
      : idle > QUIET_DAYS ? "quiet"
      : c.plan !== "paid" && proper ? "upgrade"
      : Math.max(before, now) <= 1 ? "oneFeature"
      : c.plan === "paid" && proper ? "happy"
      : null;
    if (list) {
      const { id, name, email, phone, plan, employees, createdAt, lastUsed } = c;
      lists[list].push({ id, name, email, phone, plan, employees, createdAt, lastUsed });
    }
  }
  // Biggest teams first: they matter most.
  for (const l of Object.values(lists)) l.sort((a, b) => b.employees - a.employees || a.name.localeCompare(b.name));
  const plans = { paid: 0, free: 0, trial: 0 };
  clients.forEach((c) => plans[c.plan]++);
  return {
    lists,
    plans,
    companies: clients.length,
    companiesActive: clients.filter((c) => c.lastUsed && end - +new Date(c.lastUsed) <= 30 * DAY).length,
    employees: clients.reduce((n, c) => n + c.employees, 0),
    companiesByMonth: (clients[0]?.status || []).map((_, i) => clients.filter((c) => c.status[i] > 0).length),
  };
};

const count = async () => {
  const now = new Date();
  const ours = { tenantId: { $ne: null } }; // records without a tenant belong to no client
  const [leads, work, active, quotations, messages, calls, added] = await Promise.all([
    Lead.countDocuments(ours),
    Lead.aggregate([...touches({ $lte: now }), { $count: "n" }]),
    Lead.aggregate([...touches({ $gte: new Date(now - 30 * DAY), $lte: now }), { $group: { _id: "$by" } }]),
    Quotation.countDocuments(ours),
    WhatsappMessage.countDocuments({ ...ours, direction: "out" }),
    CallLog.countDocuments(ours),
    User.aggregate([
      { $match: ours },
      { $group: { _id: { $dateToString: { date: "$createdAt", format: "%Y-%m", timezone: "Asia/Kolkata" } }, n: { $sum: 1 } } },
    ]),
  ]);
  return {
    employeesActive: active.length,
    records: { leads, followUps: work[0]?.n || 0, quotations, messages, calls },
    employeesAdded: Object.fromEntries(added.filter((a) => a._id).map((a) => [a._id, a.n])),
  };
};

let hit; // [promise, expiresAt]: these are full counts, so keep them for 5 minutes
const totals = () => {
  if (!hit || hit[1] < Date.now()) {
    const p = count();
    hit = [p, Date.now() + 300000];
    p.catch(() => { hit = null; });
  }
  return hit[0];
};

module.exports = { segments, totals };
