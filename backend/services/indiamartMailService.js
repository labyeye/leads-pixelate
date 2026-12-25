// Turns IndiaMART enquiry mails in a connected Gmail inbox into leads.
const Lead = require("../models/Lead");
const User = require("../models/User");
const Tenant = require("../models/Tenant");
const ImportedMail = require("../models/ImportedMail");
const gmail = require("./gmailService");
const { nextBatchAssignee } = require("../utils/leadAssignment");
const { getRoundRobinAssigneeId } = require("./indiamartService");
const { notifyAdmins } = require("./notifyService");
const log = require("../utils/logger").scope("IndiaMART Mail");

const DAY = 864e5;
const ENQUIRY_SUBJECT = /\b(enquir(y|ies)|inquir(y|ies)|buyer'?s?\s+(contact\s+)?details|buy\s*-?\s*leads?|requirement|quotation|missed\s+call|call\s+from)\b/i;
const STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh",
  "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Delhi",
  "Jammu and Kashmir", "Jammu & Kashmir", "Ladakh", "Puducherry", "Chandigarh",
];

const decode = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Math.min(Number(d), 0x10ffff)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&(apos|rsquo|lsquo);/gi, "'")
    .replace(/&amp;/gi, "&");

function toLines(msg) {
  const text = msg.bodyHtml
    ? decode(
        msg.bodyHtml
          .replace(/<!--[\s\S]*?-->/g, " ")
          .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ")
          .replace(/\s+/g, " ")
          .replace(/<br\s*\/?>|<\/(p|div|tr|td|th|li|h\d|table)>/gi, "\n")
          .replace(/<[^>]+>/g, " "),
      )
    : msg.bodyText || "";
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/[\s\u00a0\u200b-\u200d\ufeff]+/g, " ").replace(/^[>*\s]+|[*\s]+$/g, ""))
    .filter(Boolean);
}

// Value of "Label: value", or of a "Label" cell followed by its value on the next line.
function labelled(lines, label) {
  const inline = new RegExp(`^(?:${label})\\s*(?:[:\\-–]|\\bis\\b)\\s*(.+)$`, "i");
  const alone = new RegExp(`^(?:${label})\\s*[:\\-–]?$`, "i");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(inline);
    if (m) return m[1].trim();
    if (alone.test(lines[i])) {
      const next = lines[i + 1] === ":" ? lines[i + 2] : lines[i + 1];
      if (next) return next.replace(/^[:\-–]\s*/, "").trim();
    }
  }
  return "";
}

const last10 = (v) => String(v || "").replace(/\D/g, "").slice(-10);
const INDIAN_MOBILE = /(?<![\d])(?:\+?\s?\(?91\)?[\s-]*|0)?([6-9]\d{4}[\s-]?\d{5}|[6-9]\d{2}[\s-]\d{3}[\s-]\d{4})(?!\d)/g;
const HELPLINES = ["9696969696"]; // IndiaMART's own number, printed in its mails

function findPhone(lines, html, own) {
  const skip = new Set([...HELPLINES, ...own]);
  const indian = (s) =>
    [...String(s).matchAll(INDIAN_MOBILE)].map((m) => last10(m[1])).find((n) => !skip.has(n));
  const label = labelled(lines, "(?:buyer'?s? )?(?:mobile|phone|contact|telephone|tel|whatsapp|call)(?: ?(?:no\\.?|number|us))?");
  let n = indian(label);
  if (!n && /^\+\s?(?!91)\d[\d\s()-]{6,18}\d/.test(label)) return `+${label.match(/^\+[\d\s()-]+/)[0].replace(/\D/g, "")}`; // foreign buyer
  n =
    n ||
    [...html.matchAll(/href\s*=\s*["']?tel:([^"'>\s]+)/gi)].map((m) => indian(decodeURIComponentSafe(m[1]))).find(Boolean) ||
    lines.map(indian).find(Boolean);
  return n ? `+91-${n}` : "";
}
const decodeURIComponentSafe = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const looksLikeName = (s) =>
  /^\p{L}[\p{L}\p{M} .'’]{1,49}$/u.test(s) &&
  !/\b(india\s?mart|team|click|view|reply|call|dear|enquiry|buyer|details|requirement|mobile|phone|email|address|regards)\b/i.test(s);

/**
 * Reads one mail. Returns null when it is not an enquiry (newsletter, invoice...).
 * own: this company's own phone numbers (last 10 digits) and email addresses, which also appear in the mails.
 */
function parseMail(msg, own = { phones: [], emails: [] }) {
  const from = (msg.from.match(/<([^>]+)>/)?.[1] || msg.from).trim().toLowerCase();
  if (!/@([a-z0-9-]+\.)*indiamart\.com$/.test(from)) return null;
  const subject = msg.subject.replace(/\s+/g, " ").trim();
  if (!ENQUIRY_SUBJECT.test(subject)) return null;

  const lines = toLines(msg);
  const html = msg.bodyHtml || "";
  const phone = findPhone(lines, html, own.phones);
  const email =
    (`${html ? [...html.matchAll(/mailto:([^"'>?\s]+)/gi)].map((m) => decodeURIComponentSafe(m[1])).join(" ") : ""} ${lines.join(" ")}`
      .toLowerCase()
      .match(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/g) || [])
      .find((e) => !/@([a-z0-9-]+\.)*indiamart\.com$/.test(e) && !own.emails.includes(e)) || "";

  let name = labelled(lines, "(?:buyer'?s? |sender'?s? |contact )?(?:name|person)");
  if (!looksLikeName(name)) {
    const i = lines.findIndex((l) =>
      /^(?:(?:thanks|warm|best|kind)?\s*(?:&|and)?\s*regards|(?:buyer|sender|contact)'?s?\s+(?:contact\s+)?(?:details|information|info))\s*[:,]?$/i.test(l),
    );
    name = i >= 0 && looksLikeName(lines[i + 1] || "") ? lines[i + 1] : "";
  }

  const place = labelled(lines, "(?:city|state|location|address)(?:\\s*[/,&]\\s*(?:city|state))?");
  const hasState = (l) => STATES.find((s) => new RegExp(`\\b${s}\\b`, "i").test(l));
  const placeLine = hasState(labelled(lines, "state")) ? labelled(lines, "state") : hasState(place) ? place
    : lines.find((l) => l.length <= 60 && hasState(l) && !/intermesh|advant|sector[\s-]*142/i.test(l)) || "";

  const product = (subject.match(/(?:enquiry|inquiry|details|requirement|lead)\s+(?:for|of|on|:|-)\s*(.+)$/i)?.[1] || "").trim();
  const message = labelled(lines, "(?:buyer'?s? )?(?:message|requirement|requirement details|description)");
  return {
    name: name || "IndiaMART Buyer",
    company: labelled(lines, "(?:company|organi[sz]ation|firm|business)(?: name)?").slice(0, 120),
    phone,
    email,
    state: hasState(placeLine) || "",
    location: (placeLine || place).slice(0, 200),
    requirement: [product, message !== product ? message : ""].filter(Boolean).join(" — ").slice(0, 1000) || subject,
    text: lines.join("\n").slice(0, 4000),
  };
}

async function listMails(token, since) {
  const ids = [];
  let pageToken = "";
  do {
    const q = new URLSearchParams({ q: `from:indiamart.com after:${Math.floor(since / 1000)}`, maxResults: "100" });
    if (pageToken) q.set("pageToken", pageToken);
    const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${q}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || "Could not read Gmail");
    ids.push(...(data.messages || []).map((m) => m.id));
    pageToken = data.nextPageToken;
  } while (pageToken);
  return ids.reverse(); // oldest first
}

async function importMail(tenant, msg, own) {
  const tenantId = tenant._id;
  const receivedAt = Number.isNaN(Date.parse(msg.date)) ? new Date() : new Date(msg.date);
  const done = async (status, lead = null) => {
    await ImportedMail.updateOne(
      { tenantId, messageId: msg.id },
      { $setOnInsert: { subject: msg.subject.slice(0, 300), receivedAt, status, lead } },
      { upsert: true },
    );
    return status;
  };

  const data = parseMail(msg, own);
  if (!data) return done("ignored");
  if (!data.phone && !data.email) return done("unread");

  // The mail id doubles as the IndiaMART query id, so a run that stopped half way never makes a second lead.
  const indiamartQueryId = `mail:${msg.id}`;
  const already = await Lead.findOne({ tenantId, indiamartQueryId });
  if (already) return done("lead", already._id);

  // IndiaMART often mails twice about one buyer; within 2 days that goes on the same lead.
  const same = [];
  if (data.phone) same.push({ phone: { $regex: `${last10(data.phone).split("").join("\\D*")}$` } });
  if (data.email) same.push({ email: data.email });
  const note = { text: `IndiaMART mail: ${msg.subject}\n\n${data.text}`, addedAt: receivedAt };
  const repeat = await Lead.findOneAndUpdate(
    {
      tenantId,
      source: "IndiaMART",
      deletedAt: null,
      createdAt: { $gte: new Date(+receivedAt - 2 * DAY), $lte: new Date(+receivedAt + 2 * DAY) },
      $or: same,
    },
    { $push: { notes: note } },
  );
  if (repeat) return done("repeat", repeat._id);

  const { assigneeIds = [], assignBatchSize = 1 } = tenant.integrations.indiamart;
  const assignedTo = assigneeIds.length
    ? await nextBatchAssignee({ tenantId, key: "indiamart", assigneeIds, batchSize: assignBatchSize })
    : await getRoundRobinAssigneeId(tenantId);
  const lead = await Lead.create({
    tenantId,
    name: data.name,
    company: data.company,
    phone: data.phone,
    email: data.email,
    state: data.state,
    requirement: data.requirement,
    source: "IndiaMART",
    status: "PENDING CONTACT",
    assignedTo,
    indiamartQueryId,
    indiamartQueryType: "Email",
    indiamartQueryTime: receivedAt,
    createdAt: receivedAt,
    customFields: data.location ? { Location: data.location } : {},
    notes: [note],
    statusHistory: [{ status: "PENDING CONTACT", timestamp: receivedAt, remarks: "From IndiaMART mail" }],
  });
  return done("lead", lead._id);
}

const running = new Set();
/** Imports new IndiaMART mails for one company. retry: read again the mails that could not be read before. */
async function syncTenant(tenantId, { retry = false } = {}) {
  const key = String(tenantId);
  if (running.has(key)) throw new Error("Already checking mails. Try again in a minute");
  running.add(key);
  const result = { lead: 0, repeat: 0, unread: 0, ignored: 0, failed: 0 };
  try {
    const tenant = await Tenant.findById(tenantId);
    const mail = tenant?.integrations?.indiamart?.mail;
    if (!mail?.enabled) return result;
    let error = "";
    try {
      const user = await User.findById(mail.user).select(
        "+emailIntegration.gmail.accessToken +emailIntegration.gmail.refreshToken +emailIntegration.gmail.tokenExpiresAt",
      );
      if (!user || user.status === "inactive") throw new Error("The person whose Gmail was used is no longer active");
      const token = await gmail.getValidAccessToken(user);
      if (retry) await ImportedMail.deleteMany({ tenantId, status: "unread" });
      const since = Math.max(+mail.since, retry || !mail.lastRun ? 0 : +mail.lastRun - 2 * DAY);
      const ids = await listMails(token, since);
      const seen = new Set(
        (await ImportedMail.find({ tenantId, messageId: { $in: ids } }).select("messageId").lean()).map((m) => m.messageId),
      );
      const fresh = ids.filter((id) => !seen.has(id));
      if (fresh.length) {
        const team = await User.find({ tenantId }).select("phone email").lean();
        const own = {
          phones: [...team.map((u) => last10(u.phone)), last10(tenant.phone)].filter((p) => p.length === 10),
          emails: [...team.map((u) => u.email), user.emailIntegration.gmail.emailAddress].filter(Boolean).map((e) => e.toLowerCase()),
        };
        for (const id of fresh) {
          try {
            result[await importMail(tenant, await gmail.getMessage(token, id), own)]++;
          } catch (e) {
            result.failed++; // not recorded, so the next run tries it again
            error = `Some mails could not be saved: ${e.message}`;
            log.error("Mail import failed", { messageId: id, message: e.message });
          }
        }
      }
    } catch (e) {
      error = e.message;
      log.error("IndiaMART mail sync failed", { tenantId: key, message: e.message });
    }
    if (result.unread && !retry)
      notifyAdmins(tenantId, {
        type: "indiamart_mail",
        title: `${result.unread} IndiaMART mail(s) could not be read`,
        body: "No buyer phone or email was found in them. See Integrations → IndiaMART and add these leads by hand.",
        data: { screen: "Notifications" },
      });
    if (error && !mail.lastError)
      notifyAdmins(tenantId, {
        type: "indiamart_mail",
        title: "IndiaMART mails are not coming in",
        body: `${error}. Open Integrations → IndiaMART to fix it.`.slice(0, 480),
        data: { screen: "Notifications" },
      });
    // A failed run keeps lastRun where it was, so nothing in between is skipped.
    await Tenant.updateOne(
      { _id: tenantId },
      { $set: { "integrations.indiamart.mail.lastError": error, ...(error ? {} : { "integrations.indiamart.mail.lastRun": new Date() }) } },
    );
    return { ...result, error };
  } finally {
    running.delete(key);
  }
}

async function runAll() {
  if (!process.env.GOOGLE_GMAIL_CLIENT_ID) return;
  const tenants = await Tenant.find({ "integrations.indiamart.mail.enabled": true }).select("_id").lean();
  for (const t of tenants) await syncTenant(t._id).catch((e) => log.warn("Skipped", { message: e.message }));
}

module.exports = { parseMail, syncTenant, runAll };
