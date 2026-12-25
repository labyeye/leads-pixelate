const Meeting = require("../models/Meeting");
const Setting = require("../models/Setting");
const Tenant = require("../models/Tenant");
const google = require("./googleCalendarService");
const { notify } = require("./notifyService");
const log = require("../utils/logger").scope("Meetings");

const DEFAULTS = { days: [1, 2, 3, 4, 5, 6], start: "10:00", end: "18:00", duration: 30, gap: 0, reminders: [1440, 30], timeZone: "Asia/Kolkata" };

async function settingsFor(tenantId) {
  const s = await Setting.findOne({ tenantId: tenantId || null }).select("meetings").lean();
  return { ...DEFAULTS, ...(s?.meetings || {}) };
}

// "2026-01-05" + "10:00" on the clock in `timeZone` -> Date.
function zonedToUtc(day, time, timeZone) {
  const guess = new Date(`${day}T${time}:00Z`);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(guess)
      .map((x) => [x.type, x.value]),
  );
  const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return new Date(guess.getTime() - (shown - guess.getTime()));
}

const when = (d, timeZone) =>
  new Date(d).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone });

// Is the host free? Looks at NestLeads meetings and the host's Google calendar.
async function busyTimes(hostId, from, to, excludeId) {
  const [mine, theirs] = await Promise.all([
    Meeting.find({ host: hostId, status: "scheduled", _id: { $ne: excludeId || null }, start: { $lt: to }, end: { $gt: from } })
      .select("start end")
      .lean(),
    google.freeBusy(hostId, from, to),
  ]);
  return { mine, theirs };
}
const overlaps = (list, start, end, gapMs) =>
  list.some((b) => start < new Date(b.end).getTime() + gapMs && end > new Date(b.start).getTime() - gapMs);

// Offsets whose time has already passed when a meeting is (re)booked, so they never fire late.
const passed = (start, reminders) => reminders.filter((m) => start - Date.now() <= m * 60000);

// kind: "confirmation" | "reminder" | "rescheduled" | "cancelled". Never throws; records why it failed.
async function messageLead(meeting, lead, kind, cfg) {
  if (!meeting.sendWhatsApp) return;
  if (kind === "reminder" && meeting.response === "declined") return;
  const { sendMeetingMessage } = require("../controllers/whatsappController");
  let error = "";
  try {
    const tenant = await Tenant.findById(meeting.tenantId).select("name").lean();
    const business = tenant?.name || "our team";
    const at = when(meeting.start, cfg.timeZone);
    // A new time needs a new answer, so it goes out as a confirmation with the buttons.
    const change = kind === "cancelled";
    await sendMeetingMessage(
      meeting.tenantId,
      change ? "meeting_change" : kind === "reminder" ? "meeting_reminder" : "meeting_confirmation",
      change
        ? [lead.name, business, kind, at]
        : [lead.name, business, at, meeting.meetLink],
      lead,
      `${meeting._id}:${meeting.start.getTime()}`,
    );
  } catch (e) {
    error = e.message;
    log.warn("WhatsApp not sent", { meeting: String(meeting._id), message: e.message });
  }
  await Meeting.updateOne({ _id: meeting._id }, { whatsappError: error });
}

const tell = (meeting, type, title, lead) =>
  notify([meeting.host, meeting.createdBy], {
    tenantId: meeting.tenantId,
    type,
    title,
    body: `${lead?.name || "Lead"} · ${meeting.title}`,
    data: { screen: "Meetings", id: String(meeting._id), link: meeting.meetLink },
  });

// A tapped Accept/Decline button. Returns false when the message is not one of ours.
async function handleReply(tenantId, message) {
  const match = /^mtg:([a-f0-9]{24}):(\d+):(accept|decline)$/.exec(message.button?.payload || "");
  if (!match) return false;
  const [, id, start, answer] = match;
  const m = await Meeting.findOne({ _id: id, tenantId }).populate("lead", "name phone");
  // Ignore buttons on old messages (moved, closed or past meetings) and taps from another number.
  const digits = (v) => String(v || "").replace(/\D/g, "").slice(-10);
  if (!m || m.status !== "scheduled" || m.start.getTime() !== Number(start) || m.start < new Date()) return false;
  if (digits(m.lead?.phone) !== digits(message.from)) return false;
  const response = answer === "accept" ? "accepted" : "declined";
  if (m.response === response) return true;
  await Meeting.updateOne({ _id: m._id }, { response });
  tell(m, "meeting_response", `${m.lead.name} ${response} the meeting`, m.lead);
  return true;
}

async function sendReminders() {
  const now = Date.now();
  const upcoming = await Meeting.find({ status: "scheduled", start: { $gt: new Date(now), $lte: new Date(now + 7 * 864e5) } })
    .populate("lead", "name phone deletedAt")
    .limit(1000);
  const cache = {};
  for (const m of upcoming) {
    if (!m.lead || m.lead.deletedAt) continue;
    const cfg = (cache[m.tenantId] ||= await settingsFor(m.tenantId));
    const due = cfg.reminders.filter((r) => m.start - now <= r * 60000 && !m.reminded.includes(r));
    if (!due.length) continue;
    // Claim first so overlapping runs cannot send twice.
    const claim = await Meeting.updateOne({ _id: m._id, reminded: { $nin: due } }, { $push: { reminded: { $each: due } } });
    if (!claim.modifiedCount) continue;
    tell(m, "meeting_reminder", `Meeting at ${when(m.start, cfg.timeZone)}`, m.lead);
    await messageLead(m, m.lead, "reminder", cfg);
  }
}

async function promptOutcomes() {
  const ended = await Meeting.find({ status: "scheduled", end: { $lt: new Date(), $gt: new Date(Date.now() - 864e5) }, reminded: { $ne: -1 } })
    .populate("lead", "name")
    .limit(200);
  for (const m of ended) {
    const claim = await Meeting.updateOne({ _id: m._id, reminded: { $ne: -1 } }, { $push: { reminded: -1 } });
    if (claim.modifiedCount) tell(m, "meeting_outcome", "How did the meeting go?", m.lead);
  }
}

// Brings in changes made directly in Google Calendar, and cancels meetings of deleted leads.
async function syncFromGoogle() {
  const list = await Meeting.find({ status: "scheduled", end: { $gt: new Date() } })
    .populate("lead", "name phone deletedAt")
    .sort({ start: 1 })
    .limit(500);
  for (const m of list) {
    try {
      if (!m.lead || m.lead.deletedAt) {
        await google.deleteEvent(m.host, m.googleEventId);
        await Meeting.updateOne({ _id: m._id }, { status: "cancelled" });
        continue;
      }
      const e = await google.getEvent(m.host, m.googleEventId);
      const cfg = await settingsFor(m.tenantId);
      if (e.status === "cancelled") {
        await Meeting.updateOne({ _id: m._id }, { status: "cancelled" });
        tell(m, "meeting_changed", "Meeting cancelled in Google Calendar", m.lead);
        await messageLead(m, m.lead, "cancelled", cfg);
      } else if (e.start?.dateTime && new Date(e.start.dateTime).getTime() !== m.start.getTime()) {
        m.start = new Date(e.start.dateTime);
        m.end = new Date(e.end.dateTime);
        m.reminded = passed(m.start, cfg.reminders);
        m.response = "pending";
        await m.save();
        tell(m, "meeting_changed", `Meeting moved to ${when(m.start, cfg.timeZone)}`, m.lead);
        await messageLead(m, m.lead, "rescheduled", cfg);
      }
    } catch (e) {
      log.warn("Sync skipped", { meeting: String(m._id), message: e.message });
    }
  }
}

let running = false;
async function runMeetingJobs() {
  if (running || !google.configured()) return;
  running = true;
  try {
    await sendReminders();
    await promptOutcomes();
    await syncFromGoogle();
  } catch (e) {
    log.error("Meeting jobs failed", { message: e.message });
  } finally {
    running = false;
  }
}

module.exports = { DEFAULTS, settingsFor, zonedToUtc, when, busyTimes, overlaps, passed, messageLead, tell, handleReply, runMeetingJobs };
