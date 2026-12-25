// Tells people about leads nobody has called and follow-ups that were missed. Runs every 5 minutes.
// Each alert is claimed on the lead first, so it is sent once; several leads become one notification.
const Lead = require("../models/Lead");
const User = require("../models/User");
const CallLog = require("../models/CallLog");
const Setting = require("../models/Setting");
const Tenant = require("../models/Tenant");
const { notify, notifyAdmins } = require("./notifyService");
const log = require("../utils/logger").scope("Lead Alerts");

const MIN = 60000;
const DEFAULTS = {
  enabled: true,
  firstContactMinutes: 30,
  escalateMinutes: 60,
  autoReassign: false,
  missedFollowUp: true,
  start: "09:00",
  end: "19:00",
};

const istNow = (now) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  );
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

const describe = (leads) =>
  leads
    .slice(0, 3)
    .map((l) => l.name)
    .join(", ") + (leads.length > 3 ? ` and ${leads.length - 3} more` : "");

function groupByOwner(leads) {
  const map = new Map();
  for (const l of leads) {
    const k = String(l.assignedTo);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(l);
  }
  return map;
}

// Keeps only the leads this run managed to claim (another run may have taken some).
async function claim(leads, filter, set) {
  const mine = [];
  for (const l of leads) {
    const r = await Lead.updateOne({ _id: l._id, ...filter(l) }, { $set: set(l) }, { timestamps: false });
    if (r.modifiedCount) mine.push(l);
  }
  return mine;
}

const tapTo = (leads) => (leads.length === 1 ? { screen: "LeadDetail", id: String(leads[0]._id) } : { screen: "Leads" });

async function withoutCalls(leads) {
  if (!leads.length) return leads;
  const called = new Set((await CallLog.distinct("leadId", { leadId: { $in: leads.map((l) => l._id) } })).map(String));
  return leads.filter((l) => !called.has(String(l._id)));
}

async function runForTenant(tenantId, cfg, closed, now) {
  const base = { tenantId, deletedAt: null, assignedTo: { $ne: null } };
  const untouched = {
    ...base,
    status: "PENDING CONTACT",
    "statusHistory.1": { $exists: false },
    createdAt: { $gte: new Date(now - 3 * 1440 * MIN), $lte: new Date(now - cfg.firstContactMinutes * MIN) },
  };
  const pick = (q) => Lead.find(q).select("name assignedTo followUpDate alerts").limit(1000).lean();

  // 1. Nobody contacted a new lead: remind its owner.
  const fresh = await claim(
    await withoutCalls(await pick({ ...untouched, "alerts.firstContactAt": null })),
    () => ({ "alerts.firstContactAt": null }),
    () => ({ "alerts.firstContactAt": now }),
  );
  for (const [owner, leads] of groupByOwner(fresh))
    notify([owner], {
      tenantId,
      type: "lead_not_contacted",
      title: leads.length === 1 ? "New lead not contacted yet" : `${leads.length} new leads not contacted yet`,
      body: describe(leads),
      data: tapTo(leads),
    });

  // 2. Still nothing: tell the admins, and hand it to someone else if the company wants that.
  const late = await claim(
    await withoutCalls(
      await pick({ ...untouched, "alerts.firstContactAt": { $ne: null, $lte: new Date(now - cfg.escalateMinutes * MIN) }, "alerts.escalatedAt": null }),
    ),
    () => ({ "alerts.escalatedAt": null }),
    () => ({ "alerts.escalatedAt": now }),
  );
  if (late.length) {
    let moved = 0;
    if (cfg.autoReassign) {
      const team = await User.find({ tenantId, status: "active", role: "sales_executive" }).select("name receiveAutoAssignedLeads").lean();
      const chosen = team.filter((u) => u.receiveAutoAssignedLeads);
      const pool = chosen.length ? chosen : team;
      const given = new Map();
      let turn = 0;
      for (const l of late) {
        const others = pool.filter((u) => String(u._id) !== String(l.assignedTo));
        if (!others.length) continue;
        const next = others[turn++ % others.length];
        // Only if it is still untouched and still with the same person.
        const r = await Lead.updateOne(
          { _id: l._id, status: "PENDING CONTACT", assignedTo: l.assignedTo },
          { $set: { assignedTo: next._id }, $push: { notes: { text: `Moved to ${next.name}: not contacted in time`, addedAt: now } } },
        );
        if (!r.modifiedCount) continue;
        moved++;
        given.set(String(next._id), [...(given.get(String(next._id)) || []), l]);
      }
      for (const [to, leads] of given)
        notify([to], {
          tenantId,
          type: "lead_assigned",
          title: leads.length === 1 ? "Lead moved to you: call now" : `${leads.length} leads moved to you: call now`,
          body: describe(leads),
          data: tapTo(leads),
        });
    }
    notifyAdmins(tenantId, {
      type: "lead_not_contacted",
      title: late.length === 1 ? "A new lead is still not contacted" : `${late.length} new leads are still not contacted`,
      body: `${describe(late)}${moved ? `. ${moved} moved to another person.` : ""}`,
      data: tapTo(late),
    });
  }

  if (!cfg.missedFollowUp) return;
  // 3. Follow-up time passed an hour ago and nothing was updated.
  const overdue = { ...base, status: { $nin: closed }, followUpDate: { $ne: null, $lte: new Date(now - 60 * MIN) } };
  const missed = await claim(
    await pick({ ...overdue, $expr: { $ne: ["$alerts.missedFor", "$followUpDate"] } }),
    (l) => ({ followUpDate: l.followUpDate, "alerts.missedFor": { $ne: l.followUpDate } }),
    (l) => ({ "alerts.missedFor": l.followUpDate }),
  );
  for (const [owner, leads] of groupByOwner(missed))
    notify([owner], {
      tenantId,
      type: "followup_missed",
      title: leads.length === 1 ? "You missed a follow-up" : `You missed ${leads.length} follow-ups`,
      body: describe(leads),
      data: tapTo(leads),
    });

  // 4. Once a day, the total for the admins.
  const { day } = istNow(now);
  const first = await Setting.updateOne({ tenantId, leadAlertsDay: { $ne: day } }, { $set: { leadAlertsDay: day } });
  if (first.modifiedCount) {
    const count = await Lead.countDocuments(overdue);
    if (count)
      notifyAdmins(tenantId, {
        type: "followup_missed",
        title: `${count} missed follow-up${count > 1 ? "s" : ""} in your team`,
        body: "Open Schedule and tap Overdue to see your list.",
        data: { screen: "Leads" },
      });
  }
}

let running = false;
async function runLeadAlerts(now = new Date()) {
  if (running) return;
  running = true;
  try {
    const { time } = istNow(now);
    const [tenants, settings] = await Promise.all([
      Tenant.find({ status: "active" }).select("_id").lean(),
      Setting.find({ tenantId: { $ne: null } }).select("tenantId leadAlerts customLeadStatuses").lean(),
    ]);
    const byTenant = new Map(settings.map((s) => [String(s.tenantId), s]));
    for (const t of tenants) {
      const s = byTenant.get(String(t._id));
      const cfg = { ...DEFAULTS, ...(s?.leadAlerts || {}) };
      if (!cfg.enabled || time < cfg.start || time >= cfg.end) continue;
      const closed = ["WON", "DROP", ...(s?.customLeadStatuses || []).filter((c) => c.role === "lost").map((c) => c.value)];
      await runForTenant(t._id, cfg, closed, now).catch((e) => log.error("Tenant skipped", { tenantId: String(t._id), message: e.message }));
    }
  } catch (e) {
    log.error("Run failed", { message: e.message });
  } finally {
    running = false;
  }
}

function sanitize(input = {}) {
  const int = (v, min, max, d) => (Number.isFinite(Number(v)) && v !== "" ? Math.min(Math.max(Math.round(Number(v)), min), max) : d);
  const time = (v, d) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
  const out = {
    enabled: input.enabled !== false,
    firstContactMinutes: int(input.firstContactMinutes, 5, 1440, DEFAULTS.firstContactMinutes),
    escalateMinutes: int(input.escalateMinutes, 5, 1440, DEFAULTS.escalateMinutes),
    autoReassign: input.autoReassign === true,
    missedFollowUp: input.missedFollowUp !== false,
    start: time(input.start, DEFAULTS.start),
    end: time(input.end, DEFAULTS.end),
  };
  if (out.start >= out.end) Object.assign(out, { start: DEFAULTS.start, end: DEFAULTS.end });
  return out;
}

module.exports = { runLeadAlerts, sanitize, DEFAULTS };
