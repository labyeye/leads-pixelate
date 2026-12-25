const asyncHandler = require("express-async-handler");
const mongoose = require("mongoose");
const Meeting = require("../models/Meeting");
const GoogleAccount = require("../models/GoogleAccount");
const Lead = require("../models/Lead");
const User = require("../models/User");
const Setting = require("../models/Setting");
const google = require("../services/googleCalendarService");
const svc = require("../services/meetingService");
const wa = require("./whatsappController");
const { tenantScope } = require("../utils/tenantScope");
const { signState, readState } = require("../utils/oauthState");

const fail = (res, code, message) => {
  res.status(code);
  throw new Error(message);
};
const isAdmin = (u) => ["admin", "super_admin"].includes(u.role);
const POPULATE = [
  { path: "lead", select: "name company phone email" },
  { path: "host", select: "name" },
];

// ---- Google connection ----
const connectUrl = asyncHandler(async (req, res) => {
  if (!google.configured()) fail(res, 400, "Google Calendar is not set up on the server yet");
  const state = signState(`gcal:${req.user._id}:${req.query.from === "app" ? "app" : "web"}`);
  res.json({ success: true, data: { authUrl: google.authUrl(state) } });
});

const callback = asyncHandler(async (req, res) => {
  const done = (from, error) => {
    if (from === "app")
      return res.type("text").send(error ? `Could not connect Google: ${error}` : "Google Calendar connected. Go back to the NestLeads app.");
    const base = process.env.CLIENT_URL?.split(",")[0] || "http://localhost:5173";
    res.redirect(`${base}/meetings?tab=setup&${error ? `google_error=${encodeURIComponent(error)}` : "google_connected=1"}`);
  };
  let userId, from;
  try {
    const [tag, id, f] = readState(req.query.state).split(":");
    if (tag !== "gcal") throw new Error();
    userId = id;
    from = f;
  } catch {
    return done("web", "The link expired. Please try again");
  }
  try {
    if (req.query.error || !req.query.code) throw new Error("Access was not allowed");
    const user = await User.findById(userId);
    if (!user) throw new Error("User not found");
    await google.connect(user, req.query.code);
    done(from);
  } catch (e) {
    done(from, e.message);
  }
});

const disconnect = asyncHandler(async (req, res) => {
  await google.disconnect(req.user._id);
  res.json({ success: true });
});

// ---- Setup: connection, working hours, templates ----
const getSetup = asyncHandler(async (req, res) => {
  const tenantId = req.user.tenantId || null;
  const [me, accounts, settings, templates] = await Promise.all([
    GoogleAccount.findOne({ user: req.user._id }).lean(),
    GoogleAccount.find({ ...tenantScope(req), connected: true }).populate("user", "name").lean(),
    svc.settingsFor(tenantId),
    wa.meetingTemplateStatus(tenantId),
  ]);
  const hosts = accounts
    .filter((a) => a.user && (isAdmin(req.user) || String(a.user._id) === String(req.user._id)))
    .map((a) => ({ _id: a.user._id, name: a.user.name }));
  res.json({
    success: true,
    data: {
      configured: google.configured(),
      connected: !!me?.connected,
      email: me?.email || "",
      userId: req.user._id,
      canEdit: isAdmin(req.user),
      hosts,
      settings,
      templates,
    },
  });
});

const saveSettings = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const time = (v, d) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
  const int = (v, min, max, d) => (Number.isFinite(Number(v)) ? Math.min(Math.max(Math.round(Number(v)), min), max) : d);
  const cur = await svc.settingsFor(req.user.tenantId);
  const meetings = {
    days: Array.isArray(b.days) ? [...new Set(b.days.map(Number).filter((d) => d >= 0 && d <= 6))] : cur.days,
    start: time(b.start, cur.start),
    end: time(b.end, cur.end),
    duration: int(b.duration, 15, 240, cur.duration),
    gap: int(b.gap, 0, 120, cur.gap),
    reminders: Array.isArray(b.reminders)
      ? [...new Set(b.reminders.map((v) => int(v, 5, 10080, 0)).filter(Boolean))].slice(0, 3)
      : cur.reminders,
    timeZone: cur.timeZone,
  };
  if (meetings.start >= meetings.end) fail(res, 400, "End time must be after start time");
  await Setting.findOneAndUpdate({ tenantId: req.user.tenantId || null }, { meetings }, { upsert: true });
  res.json({ success: true, data: meetings });
});

const createTemplates = asyncHandler(async (req, res) => {
  try {
    await wa.createMeetingTemplates(req.user);
  } catch (e) {
    fail(res, 400, e.message);
  }
  res.json({ success: true, data: await wa.meetingTemplateStatus(req.user.tenantId || null) });
});

// ---- Meetings ----
async function findHost(req, res, hostId) {
  const id = hostId || req.user._id;
  if (!mongoose.isValidObjectId(id)) fail(res, 400, "Invalid host");
  if (String(id) !== String(req.user._id) && !isAdmin(req.user)) fail(res, 403, "You can only book meetings for yourself");
  const host = await User.findOne({ _id: id, ...tenantScope(req) }).select("name");
  if (!host) fail(res, 404, "Host not found");
  return host;
}

async function findLead(req, res, leadId) {
  const lead = mongoose.isValidObjectId(leadId) && (await Lead.findOne({ _id: leadId, deletedAt: null, ...tenantScope(req) }));
  if (!lead) fail(res, 404, "Lead not found");
  if (req.user.role === "sales_executive" && String(lead.assignedTo) !== String(req.user._id))
    fail(res, 403, "This lead is not assigned to you");
  return lead;
}

const getSlots = asyncHandler(async (req, res) => {
  const day = String(req.query.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail(res, 400, "Pick a date");
  const host = await findHost(req, res, req.query.host);
  const cfg = await svc.settingsFor(req.user.tenantId);
  const length = Math.min(Math.max(Number(req.query.duration) || cfg.duration, 15), 240) * 60000;
  if (!cfg.days.includes(new Date(`${day}T00:00:00Z`).getUTCDay())) return res.json({ success: true, data: [] });
  const open = svc.zonedToUtc(day, cfg.start, cfg.timeZone);
  const close = svc.zonedToUtc(day, cfg.end, cfg.timeZone);
  const { mine, theirs } = await svc.busyTimes(host._id, open, close, req.query.exclude);
  // A meeting being moved is also in Google's busy list; ignore that one block.
  const own = req.query.exclude && mongoose.isValidObjectId(req.query.exclude) && (await Meeting.findOne({ _id: req.query.exclude, host: host._id }));
  const busy = theirs.filter((b) => !own || b.start.getTime() !== own.start.getTime() || b.end.getTime() !== own.end.getTime());
  const slots = [];
  for (let t = open.getTime(); t + length <= close.getTime(); t += length + cfg.gap * 60000) {
    if (t <= Date.now()) continue;
    if (svc.overlaps(mine, t, t + length, cfg.gap * 60000) || svc.overlaps(busy, t, t + length, 0)) continue;
    slots.push(new Date(t).toISOString());
  }
  res.json({ success: true, data: slots });
});

const list = asyncHandler(async (req, res) => {
  const q = { ...tenantScope(req) };
  if (req.query.lead && mongoose.isValidObjectId(req.query.lead)) q.lead = req.query.lead;
  const range = {};
  if (!isNaN(new Date(req.query.from))) range.$gte = new Date(req.query.from);
  if (!isNaN(new Date(req.query.to))) range.$lte = new Date(req.query.to);
  if (Object.keys(range).length) q.start = range;
  if (req.user.role === "sales_executive") q.$or = [{ host: req.user._id }, { createdBy: req.user._id }];
  const data = await Meeting.find(q).sort({ start: 1 }).limit(1000).populate(POPULATE);
  res.json({ success: true, data });
});

// Stops two requests for the same host from both passing the free-time check (the API runs as one process).
const locks = new Map();
async function withHostLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(key, next);
  try {
    return await next;
  } finally {
    if (locks.get(key) === next) locks.delete(key);
  }
}

async function assertFree(res, hostId, start, end, cfg, current) {
  const { mine, theirs } = await svc.busyTimes(hostId, start, end, current?._id);
  const others = theirs.filter((b) => !current || b.start >= current.end || b.end <= current.start);
  if (svc.overlaps(mine, start.getTime(), end.getTime(), cfg.gap * 60000) || svc.overlaps(others, start.getTime(), end.getTime(), 0))
    fail(res, 409, "That time is no longer free. Pick another slot");
}

function readTime(req, res, cfg) {
  const start = new Date(req.body.start);
  if (isNaN(start) || start <= new Date()) fail(res, 400, "Pick a time in the future");
  const minutes = Math.min(Math.max(Number(req.body.duration) || cfg.duration, 15), 240);
  return { start, end: new Date(start.getTime() + minutes * 60000) };
}

const book = asyncHandler(async (req, res) => {
  const requestId = req.body.requestId ? `${req.user._id}:${String(req.body.requestId).slice(0, 64)}` : undefined;
  const lead = await findLead(req, res, req.body.lead);
  const host = await findHost(req, res, req.body.host);
  const cfg = await svc.settingsFor(req.user.tenantId);
  const { start, end } = readTime(req, res, cfg);

  const meeting = await withHostLock(String(host._id), async () => {
    const existing = requestId && (await Meeting.findOne({ requestId }));
    if (existing) return existing;
    await assertFree(res, host._id, start, end, cfg);
    const m = new Meeting({
      tenantId: req.user.tenantId || null,
      lead: lead._id,
      host: host._id,
      createdBy: req.user._id,
      title: String(req.body.title || "").trim().slice(0, 140) || `Meeting with ${lead.name}`,
      notes: String(req.body.notes || "").slice(0, 2000),
      start,
      end,
      sendWhatsApp: req.body.sendWhatsApp !== false,
      reminded: svc.passed(start, cfg.reminders),
      requestId,
    });
    // Google first: if it fails nothing is saved.
    const event = await google.createEvent(host._id, { id: String(m._id), title: m.title, notes: m.notes, start, end, email: lead.email });
    m.googleEventId = event.id;
    m.meetLink = event.meetLink;
    try {
      await m.save();
    } catch (e) {
      await google.deleteEvent(host._id, event.id).catch(() => {});
      throw e;
    }
    svc.tell(m, "meeting_booked", `Meeting booked: ${svc.when(start, cfg.timeZone)}`, lead);
    await svc.messageLead(m, lead, "confirmation", cfg);
    return m;
  });
  res.status(201).json({ success: true, data: await Meeting.findById(meeting._id).populate(POPULATE) });
});

async function findMeeting(req, res) {
  const m = mongoose.isValidObjectId(req.params.id) && (await Meeting.findOne({ _id: req.params.id, ...tenantScope(req) }));
  if (!m) fail(res, 404, "Meeting not found");
  if (req.user.role === "sales_executive" && ![m.host, m.createdBy].some((u) => String(u) === String(req.user._id)))
    fail(res, 403, "This is not your meeting");
  return m;
}

// body.action: reschedule (start, duration) | cancel | completed | no_show | resend
const update = asyncHandler(async (req, res) => {
  const m = await findMeeting(req, res);
  const lead = await Lead.findById(m.lead);
  const cfg = await svc.settingsFor(req.user.tenantId);
  const { action } = req.body;
  if (["reschedule", "cancel", "resend"].includes(action) && m.status !== "scheduled")
    fail(res, 400, "This meeting is already closed");

  if (action === "reschedule") {
    const { start, end } = readTime(req, res, cfg);
    await withHostLock(String(m.host), async () => {
      await assertFree(res, m.host, start, end, cfg, m);
      await google.moveEvent(m.host, m.googleEventId, start, end);
      Object.assign(m, { start, end, reminded: svc.passed(start, cfg.reminders), response: "pending" });
      await m.save();
    });
    svc.tell(m, "meeting_changed", `Meeting moved to ${svc.when(start, cfg.timeZone)}`, lead);
    if (lead) await svc.messageLead(m, lead, "rescheduled", cfg);
  } else if (action === "cancel") {
    await google.deleteEvent(m.host, m.googleEventId);
    m.status = "cancelled";
    await m.save();
    svc.tell(m, "meeting_changed", "Meeting cancelled", lead);
    if (lead) await svc.messageLead(m, lead, "cancelled", cfg);
  } else if (action === "completed" || action === "no_show") {
    if (m.status === "cancelled") fail(res, 400, "This meeting was cancelled");
    m.status = action;
    await m.save();
  } else if (action === "resend") {
    m.sendWhatsApp = true;
    await m.save();
    if (lead) await svc.messageLead(m, lead, "confirmation", cfg);
  } else fail(res, 400, "Unknown action");

  res.json({ success: true, data: await Meeting.findById(m._id).populate(POPULATE) });
});

module.exports = { connectUrl, callback, disconnect, getSetup, saveSettings, createTemplates, getSlots, list, book, update };
