// Which Nest Leads features each organisation really uses, per calendar month (India time), for the last 12 months.
// Counts records people create (a follow-up, a quotation, a call), so it reaches back further than page views.
const Lead = require("../models/Lead");

const TZ = "Asia/Kolkata";
const MONTHS = 12;

// `auto` marks what the system does by itself (leads arriving from IndiaMART, automatic WhatsApp messages). It is shown
// as a feature, but it does not make an account "active": leads can keep arriving long after the team has stopped.
// `at` is the date field a record is counted on (default createdAt).
const FEATURES = [
  { key: "followUps", label: "Lead follow-ups", unit: "updates" },
  { key: "leads", label: "Leads added by hand", unit: "leads" },
  { key: "capture", label: "Automatic lead capture", unit: "leads", auto: true },
  { key: "calls", label: "Calls from the CRM", unit: "calls", model: "CallLog", match: { callType: { $ne: "automated_ai" } } },
  { key: "aiCalls", label: "AI calling", unit: "calls", model: "CallLog", match: { callType: "automated_ai" } },
  { key: "whatsapp", label: "WhatsApp chat", unit: "messages", model: "WhatsappMessage", match: { direction: "out", sentBy: { $ne: null } } },
  { key: "whatsappAuto", label: "Automatic WhatsApp messages", unit: "messages", model: "WhatsappMessage", match: { direction: "out", sentBy: null }, auto: true },
  { key: "campaigns", label: "WhatsApp campaigns", unit: "campaigns", model: "WhatsappCampaign" },
  { key: "email", label: "Email", unit: "emails", model: "Email", match: { direction: "outbound" }, at: "sentAt" },
  { key: "meetings", label: "Meetings", unit: "meetings", model: "Meeting" },
  { key: "tasks", label: "Tasks", unit: "tasks", model: "Task" },
  { key: "quotations", label: "Quotations", unit: "quotations", model: "Quotation" },
  { key: "clients", label: "Clients", unit: "clients", model: "Client" },
  { key: "orders", label: "Orders and invoices", unit: "documents", model: "TradeDoc" },
  { key: "products", label: "Product catalogue", unit: "products", model: "Product" },
  { key: "documents", label: "Document vault", unit: "uploads", model: "Document" },
  { key: "social", label: "Social posts", unit: "posts", model: "SocialPost", match: { source: { $nin: ["autopilot", "imported"] } } },
  { key: "autopilot", label: "Social Autopilot", unit: "posts", model: "SocialPost", match: { source: "autopilot" } },
  { key: "printing", label: "Factory printing", unit: "entries", model: "PrintingLog" },
];

const monthOf = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ }).slice(0, 7);
const lastMonths = (end) => {
  const [y, m] = monthOf(end).split("-").map(Number);
  return Array.from({ length: MONTHS }, (_, i) => new Date(Date.UTC(y, m - MONTHS + i, 1)).toISOString().slice(0, 7));
};
const startOf = (month) => Date.parse(`${month}-01T00:00:00+05:30`);

// Pure, so it can be checked without a database. usage: { months, counts: Map id -> { feature: [12] }, days: Map id -> [12] }
// status per month: 0 no account yet, 1 not used, 2 active (any feature used by a person), 3 using properly = someone
// followed up leads on at least a third of the days so far AND at least one more feature was used.
const summarise = (clients, { months, counts, days, last }, end) =>
  clients.map((c) => {
    const usage = counts.get(c.id) || {};
    const worked = days.get(c.id) || Array(MONTHS).fill(0);
    const born = +new Date(c.createdAt);
    const used = months.map((_, i) => FEATURES.filter((f) => !f.auto && usage[f.key]?.[i]).length);
    const status = months.map((m, i) => {
      const next = Math.min(i + 1 < months.length ? startOf(months[i + 1]) : Infinity, end);
      if (born >= next) return 0;
      if (!used[i]) return 1;
      const lived = Math.max(1, Math.ceil((next - Math.max(startOf(m), born)) / 86400000));
      return worked[i] >= Math.ceil(lived / 3) && used[i] >= 2 ? 3 : 2;
    });
    return { ...c, createdMonth: months.indexOf(monthOf(born)), usage, days: worked, used, status, lastUsed: last?.get(c.id) || null };
  });

// Every time a person worked on a lead: a status update or a note. The first history entry is the lead being created,
// and entries without a person come from integrations or the AI caller. Gives { tenantId, by, at }.
const touches = (range) => [
  { $match: { tenantId: { $ne: null }, ...(range.$gte ? { updatedAt: { $gte: range.$gte } } : {}) } }, // an update always moves updatedAt
  {
    $project: {
      tenantId: 1,
      t: {
        $concatArrays: [
          {
            $map: {
              input: { $cond: [{ $gt: [{ $size: { $ifNull: ["$statusHistory", []] } }, 1] }, { $slice: ["$statusHistory", 1, { $size: "$statusHistory" }] }, []] },
              in: { by: "$$this.changedBy", at: "$$this.timestamp" },
            },
          },
          { $map: { input: { $ifNull: ["$notes", []] }, in: { by: "$$this.addedBy", at: "$$this.addedAt" } } },
        ],
      },
    },
  },
  { $unwind: "$t" },
  { $match: { "t.by": { $ne: null }, "t.at": range } },
  { $project: { _id: 0, tenantId: 1, by: "$t.by", at: "$t.at" } },
];

const collect = async (end) => {
  const months = lastMonths(end);
  const at = new Map(months.map((m, i) => [m, i]));
  const range = { $gte: new Date(startOf(months[0])), $lte: new Date(end) };
  const counts = new Map();
  const days = new Map();
  const last = new Map(); // organisation -> when a person last recorded anything
  const slot = (map, id, empty) => map.get(id) || map.set(id, empty()).get(id);
  const zeros = () => Array(MONTHS).fill(0);
  const add = (f, id, month, n, when) => {
    if (!n || !at.has(month)) return;
    (slot(counts, id, () => ({}))[f.key] ||= zeros())[at.get(month)] += n;
    if (!f.auto && when && !(last.get(id) >= when)) last.set(id, when);
  };
  const byKey = Object.fromEntries(FEATURES.map((f) => [f.key, f]));
  const month = (field) => ({ $dateToString: { date: field, format: "%Y-%m", timezone: TZ } });

  const [works, made, ...records] = await Promise.all([
    Lead.aggregate([
      ...touches(range),
      { $group: { _id: { tenant: "$tenantId", day: { $dateToString: { date: "$at", format: "%Y-%m-%d", timezone: TZ } } }, n: { $sum: 1 }, last: { $max: "$at" } } },
    ]),
    Lead.aggregate([
      { $match: { tenantId: { $ne: null }, createdAt: range } },
      // Whoever adds a lead is on its first history entry; an integration leaves that empty.
      { $project: { tenantId: 1, createdAt: 1, by: { $arrayElemAt: ["$statusHistory.changedBy", 0] } } },
      { $group: { _id: { tenant: "$tenantId", month: month("$createdAt"), hand: { $gt: ["$by", null] } }, n: { $sum: 1 }, last: { $max: "$createdAt" } } },
    ]),
    ...FEATURES.filter((f) => f.model).map((f) => {
      const field = f.at || "createdAt";
      return require(`../models/${f.model}`)
        .aggregate([
          { $match: { ...f.match, tenantId: { $ne: null }, [field]: range } },
          { $group: { _id: { tenant: "$tenantId", month: month(`$${field}`) }, n: { $sum: 1 }, last: { $max: `$${field}` } } },
        ])
        .then((rows) => ({ f, rows }));
    }),
  ]);

  for (const w of works) {
    const id = String(w._id.tenant);
    const m = w._id.day.slice(0, 7);
    add(byKey.followUps, id, m, w.n, w.last);
    if (at.has(m)) slot(days, id, zeros)[at.get(m)]++;
  }
  for (const r of made) add(r._id.hand ? byKey.leads : byKey.capture, String(r._id.tenant), r._id.month, r.n, r.last);
  for (const { f, rows } of records) for (const r of rows) add(f, String(r._id.tenant), r._id.month, r.n, r.last);
  return { months, counts, days, last };
};

// Changing a filter must not rescan a year of records: keep the result for 5 minutes.
const cache = new Map(); // "now" or end time -> [promise, expiresAt]
const usageByMonth = (end) => {
  const key = Date.now() - end < 60000 ? "now" : String(end);
  const hit = cache.get(key);
  if (hit && hit[1] > Date.now()) return hit[0];
  if (cache.size > 20) cache.clear();
  const p = collect(end);
  cache.set(key, [p, Date.now() + 300000]);
  p.catch(() => cache.delete(key));
  return p;
};

module.exports = { FEATURES, usageByMonth, summarise, lastMonths, touches };
