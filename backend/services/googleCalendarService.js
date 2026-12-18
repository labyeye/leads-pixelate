const GoogleAccount = require("../models/GoogleAccount");
const { encrypt, decrypt } = require("../utils/encryption");

const API = "https://www.googleapis.com/calendar/v3";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPES = [
  "https://www.googleapis.com/auth/calendar.events.owned",
  "https://www.googleapis.com/auth/calendar.freebusy",
];

const configured = () => !!(process.env.GOOGLE_CALENDAR_CLIENT_ID && process.env.GOOGLE_CALENDAR_CLIENT_SECRET);
const redirectUri = () =>
  process.env.GOOGLE_CALENDAR_REDIRECT_URI ||
  "https://leads-backend.pixelatenest.com/api/google-calendar/callback";

const authUrl = (state) =>
  "https://accounts.google.com/o/oauth2/v2/auth?" +
  new URLSearchParams({
    client_id: process.env.GOOGLE_CALENDAR_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: ["openid", "email", ...SCOPES].join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
  });

async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CALENDAR_CLIENT_ID,
      client_secret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
      ...params,
    }),
  });
  const data = await res.json();
  if (data.error) {
    const err = new Error(data.error_description || data.error);
    err.code = data.error;
    throw err;
  }
  return data;
}

async function connect(user, code) {
  const t = await tokenRequest({ code, redirect_uri: redirectUri(), grant_type: "authorization_code" });
  if (!SCOPES.every((s) => String(t.scope).split(" ").includes(s)))
    throw new Error("Please tick both calendar permissions on Google's screen and try again");
  if (!t.refresh_token) throw new Error("Google did not grant offline access. Please try again");
  let email = "";
  try {
    email = JSON.parse(Buffer.from(t.id_token.split(".")[1], "base64url")).email || "";
  } catch {}
  await GoogleAccount.findOneAndUpdate(
    { user: user._id },
    { tenantId: user.tenantId || null, email, refreshToken: encrypt(t.refresh_token), connected: true },
    { upsert: true },
  );
}

async function disconnect(userId) {
  const acc = await GoogleAccount.findOne({ user: userId }).select("+refreshToken");
  if (!acc) return;
  if (acc.refreshToken)
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      body: new URLSearchParams({ token: decrypt(acc.refreshToken) }),
    }).catch(() => {});
  await acc.deleteOne();
}

async function accessToken(userId) {
  const acc = await GoogleAccount.findOne({ user: userId, connected: true }).select("+refreshToken");
  if (!acc) throw Object.assign(new Error("Google Calendar is not connected for this person"), { statusCode: 400 });
  try {
    return (await tokenRequest({ refresh_token: decrypt(acc.refreshToken), grant_type: "refresh_token" })).access_token;
  } catch (e) {
    if (e.code !== "invalid_grant") throw e;
    acc.connected = false;
    await acc.save();
    require("./notifyService").notify([userId], {
      tenantId: acc.tenantId,
      type: "google_disconnected",
      title: "Google Calendar disconnected",
      body: "Connect Google again to keep booking meetings.",
      data: { screen: "Meetings" },
    });
    throw Object.assign(new Error("Google access was removed. Connect Google again"), { statusCode: 400 });
  }
}

async function call(userId, path, { method = "GET", body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await accessToken(userId)}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 204) return {};
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw Object.assign(new Error(`Google Calendar: ${data?.error?.message || res.status}`), {
      statusCode: 502,
      googleStatus: res.status,
    });
  return data;
}

const events = "/calendars/primary/events";

async function freeBusy(userId, from, to) {
  const data = await call(userId, "/freeBusy", {
    method: "POST",
    body: { timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: "primary" }] },
  });
  return (data.calendars?.primary?.busy || []).map((b) => ({ start: new Date(b.start), end: new Date(b.end) }));
}

const linkOf = (e) =>
  e.hangoutLink || e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri || "";

// The event id comes from the meeting's own id, so retrying a booking can never make a second event.
async function createEvent(userId, { id, title, notes, start, end, email }) {
  let e;
  try {
    e = await call(userId, `${events}?conferenceDataVersion=1&sendUpdates=all`, {
      method: "POST",
      body: {
        id,
        summary: title,
        description: notes,
        start: { dateTime: start.toISOString() },
        end: { dateTime: end.toISOString() },
        attendees: email ? [{ email }] : [],
        conferenceData: { createRequest: { requestId: id, conferenceSolutionKey: { type: "hangoutsMeet" } } },
      },
    });
  } catch (err) {
    if (err.googleStatus !== 409) throw err;
    e = await getEvent(userId, id);
  }
  // Google can create the Meet link a moment after the event.
  for (let i = 0; i < 3 && !linkOf(e); i++) {
    await new Promise((r) => setTimeout(r, 1500));
    e = await getEvent(userId, id);
  }
  if (!linkOf(e)) {
    await deleteEvent(userId, id).catch(() => {});
    throw Object.assign(new Error("Google did not return a Meet link. Please try again"), { statusCode: 502 });
  }
  return { id: e.id, meetLink: linkOf(e) };
}

const getEvent = (userId, id) => call(userId, `${events}/${id}`);
const moveEvent = (userId, id, start, end) =>
  call(userId, `${events}/${id}?sendUpdates=all`, {
    method: "PATCH",
    body: { start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() } },
  });
async function deleteEvent(userId, id) {
  try {
    await call(userId, `${events}/${id}?sendUpdates=all`, { method: "DELETE" });
  } catch (e) {
    if (![404, 410].includes(e.googleStatus)) throw e;
  }
}

module.exports = { configured, authUrl, connect, disconnect, freeBusy, createEvent, getEvent, moveEvent, deleteEvent };
