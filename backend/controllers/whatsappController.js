const asyncHandler = require("express-async-handler");
const { safeEqual, validSignature } = require("../utils/safeEqual");
const { tenantScope, safeBody } = require("../utils/tenantScope");
const crypto = require("crypto");
const WhatsappTemplate = require("../models/WhatsappTemplate");
const WhatsappCampaign = require("../models/WhatsappCampaign");
const Lead = require("../models/Lead");
const optOut = require("../services/optOutService");
const { leadScope, phoneKey } = require("../utils/leadAccess");
const WhatsappMessage = require("../models/WhatsappMessage");
const Tenant = require("../models/Tenant");
const Document = require("../models/Document");
const Quotation = require("../models/Quotation");
const Setting = require("../models/Setting");
const path = require("path");
const { encrypt, decrypt } = require("../utils/encryption");
const log = require("../utils/logger").scope("WhatsApp");

const WA_API = "https://graph.facebook.com/v20.0";

function getTenantQuery(user) {
  return user.tenantId ? { _id: user.tenantId } : { ownerUser: user._id };
}

async function getWaBase(user) {
  const tenant = await Tenant.findOne(getTenantQuery(user));
  const wa = tenant?.integrations?.whatsapp;
  if (!wa?.isConnected || !wa?.accessToken) return null;
  return {
    tenantId: tenant._id,
    accessToken: decrypt(wa.accessToken),
    wabaId: wa.wabaId,
    webhookVerifyToken: wa.webhookVerifyToken,
    lastSyncAt: wa.lastSyncAt,
    phoneNumbers: wa.phoneNumbers || [],
  };
}

function resolvePhoneNumberId(wa, requestedId) {
  if (!wa || !wa.phoneNumbers.length) return null;
  if (requestedId) {
    const found = wa.phoneNumbers.find((p) => p.phoneNumberId === requestedId);
    return found ? requestedId : null;
  }
  if (wa.phoneNumbers.length === 1) return wa.phoneNumbers[0].phoneNumberId;
  return null;
}

function formatPhone(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length > 10) return digits;
  if (digits.length === 10) return "91" + digits;
  return digits;
}
exports.formatPhone = formatPhone;

function resolveVariable(fieldKey, customValue, lead) {
  const map = {
    name: lead.name,
    company: lead.company,
    phone: lead.phone,
    location: lead.location,
    requirement: lead.requirement,
    budget: lead.budget,
    quotationNumber: lead.quotationNumber,
    total: lead.total,
    custom: customValue,
  };
  if (String(fieldKey).startsWith("perf_")) return lead[fieldKey] ?? "0"; // staff performance values
  return map[fieldKey] || customValue || "";
}

// headerMedia ({ id, filename }) swaps the template's saved header file for a vault document.
function buildTemplateComponents(template, variableMapping, lead, headerMedia) {
  const components = [];

  if (headerMedia && ["DOCUMENT", "IMAGE"].includes(template.headerType)) {
    const type = template.headerType.toLowerCase();
    components.push({
      type: "header",
      parameters: [
        {
          type,
          [type]:
            type === "document"
              ? { id: headerMedia.id, filename: headerMedia.filename }
              : { id: headerMedia.id },
        },
      ],
    });
  } else if (
    template.headerType === "TEXT" &&
    template.headerText &&
    /\{\{\d+\}\}/.test(template.headerText) // a header with no {{variable}} takes no parameters (Meta 132000 otherwise)
  ) {
    components.push({
      type: "header",
      parameters: [{ type: "text", text: template.headerText }],
    });
  } else if (template.headerType === "DOCUMENT" && template.headerMediaId) {
    components.push({
      type: "header",
      parameters: [
        {
          type: "document",
          document: {
            id: template.headerMediaId,
            filename: template.headerMediaName || "document.pdf",
          },
        },
      ],
    });
  } else if (template.headerType === "IMAGE" && template.headerMediaId) {
    components.push({
      type: "header",
      parameters: [{ type: "image", image: { id: template.headerMediaId } }],
    });
  }

  // Meta wants exactly as many body parameters as the template has {{n}}: no more, no fewer, none empty.
  const count = template.variableCount || 0;
  if (count > 0) {
    const byPos = new Map((variableMapping || []).map((v) => [v.position, v]));
    const params = Array.from({ length: count }, (_, i) => {
      const v = byPos.get(i + 1);
      const text = v ? resolveVariable(v.fieldKey, v.customValue, lead) : "";
      return { type: "text", text: String(text || "").trim() || "-" };
    });
    components.push({ type: "body", parameters: params });
  }

  return components;
}

// Loads a vault document of this tenant and uploads it to WhatsApp (media ids are per
// number and expire after 30 days, so we upload per send instead of caching).
async function loadVaultDoc(user, documentId) {
  const doc = await Document.findOne({
    _id: documentId,
    ...(user.tenantId ? { tenantId: user.tenantId } : {}),
  });
  if (!doc) throw new Error("Document not found in the vault");
  return doc;
}

// Plain-language reasons for the Meta error codes we actually see in practice.
const WA_ERROR_REASONS = {
  10: "App has no permission for this WhatsApp account (token / assets / WABA ID)",
  190: "Access token expired or invalid",
  100: "Invalid parameter (wrong Phone Number ID / WABA ID, or bad payload)",
  130429: "Rate limit hit — sending too fast",
  131000: "Something went wrong on Meta's side",
  131026:
    "Message undeliverable — recipient is not on WhatsApp or hasn't accepted the new Terms",
  131030:
    "Recipient not in the allowed list (app/number in sandbox or Development mode)",
  131042:
    "Payment issue — add a payment method to the WhatsApp Business account",
  131045: "Sending number is not registered / needs registration",
  131047: "More than 24h since the lead last replied — a template is required",
  131048: "Spam rate limit hit for this number",
  131049:
    "Meta limited this marketing message to this user (frequency cap / low engagement)",
  131051: "Unsupported message type",
  131053: "Media upload / format problem",
  131056: "Too many messages to the same recipient too fast",
  132000: "Template variable count doesn't match the template",
  132001:
    "Template or language not found / not approved in this WABA — press Sync Templates",
  132005: "Translated template text is too long",
  132012: "Template variable format mismatch",
  132015: "Template is paused (poor quality)",
  132016: "Template is disabled (poor quality)",
  133010: "Sending number is not registered",
};

// Meta errors carry code/subcode/fbtrace_id that the plain message hides. Log them
// (never the token) and surface the code in the message so it shows in the UI.
function metaError(step, data, ctx = {}) {
  const e = data?.error || {};
  log.error(`Meta API error during ${step}`, {
    code: e.code,
    subcode: e.error_subcode,
    type: e.type,
    message: e.message,
    userMsg: e.error_user_msg,
    details: e.error_data?.details,
    fbtrace_id: e.fbtrace_id,
    ...ctx,
  });
  const tag = e.code
    ? ` [Meta ${e.code}${e.error_subcode ? "/" + e.error_subcode : ""}]`
    : "";
  const hint = WA_ERROR_REASONS[e.code] ? ` — ${WA_ERROR_REASONS[e.code]}` : "";
  return new Error(
    (e.error_user_msg || e.message || "WhatsApp API error") + tag + hint,
  );
}

async function uploadVaultDoc(phoneNumberId, accessToken, doc) {
  const buffer = await require("fs").promises.readFile(
    path.join(__dirname, "../uploads", doc.filePath),
  );
  return uploadMediaBuffer(phoneNumberId, accessToken, buffer, doc.mimeType, doc.fileName);
}

async function uploadMediaBuffer(phoneNumberId, accessToken, buffer, mimeType, fileName) {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mimeType);
  form.append("file", new Blob([buffer], { type: mimeType }), fileName);
  const r = await fetch(`${WA_API}/${phoneNumberId}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  const data = await r.json();
  if (!r.ok) throw metaError("media upload", data, { phoneNumberId });
  return { id: data.id, filename: fileName };
}

// A template can only carry a vault file if its header is a matching media slot.
function checkHeaderFits(template, doc) {
  if (!["DOCUMENT", "IMAGE"].includes(template.headerType))
    return "This template has no Document/Image header. Pick a template with a Document header to attach a file.";
  if (template.headerType === "IMAGE" && !doc.mimeType.startsWith("image/"))
    return "This template's header is an image. Pick an image from the vault, or use a Document-header template.";
  return null;
}

async function postWa(phoneNumberId, accessToken, body) {
  const r = await fetch(`${WA_API}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
  });
  const data = await r.json();
  if (!r.ok)
    throw metaError("send message", data, { phoneNumberId, type: body.type });
  log.info("Message ACCEPTED by Meta (waiting for sent/delivered/read)", {
    wamid: data?.messages?.[0]?.id,
    to: body.to,
    type: body.type,
    phoneNumberId,
  });
  return data;
}

// ---- inbox: every message we send or receive is kept so it shows in the WhatsApp Inbox ----
// What a template looked like once its {{n}} were filled, for the chat bubble.
function renderTemplateText(template, components, extra = "") {
  const body = (components || []).find((c) => c.type === "body");
  const text = String(template.bodyText || "").replace(
    /\{\{(\d+)\}\}/g,
    (_, n) => body?.parameters?.[Number(n) - 1]?.text ?? "",
  );
  const head = template.headerType === "TEXT" && template.headerText ? `${template.headerText}\n` : "";
  return [extra, `${head}${text}`.trim()].filter(Boolean).join("\n");
}

// Saves an outgoing message. Never throws: a send that already went out must not fail on bookkeeping.
async function recordOutgoing({ tenantId, phone, text, result, userId, source = "chat" }) {
  try {
    await WhatsappMessage.create({
      tenantId,
      phone,
      direction: "out",
      text: String(text || "").slice(0, 4000),
      waMessageId: result?.messages?.[0]?.id,
      source,
      sentBy: userId,
    });
  } catch (err) {
    log.error("Could not save sent message to the inbox", { message: err.message });
  }
}

// What an incoming message of any type looks like in the inbox.
function describeIncoming(m) {
  switch (m.type) {
    case "text":
      return m.text?.body || "";
    case "button":
      return m.button?.text || m.button?.payload || "(button reply)";
    case "interactive":
      return m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "(reply)";
    case "image":
      return `📷 Photo${m.image?.caption ? `: ${m.image.caption}` : ""}`;
    case "video":
      return `🎥 Video${m.video?.caption ? `: ${m.video.caption}` : ""}`;
    case "audio":
      return "🎤 Voice message";
    case "document":
      return `📄 ${m.document?.filename || "Document"}${m.document?.caption ? `: ${m.document.caption}` : ""}`;
    case "sticker":
      return "Sticker";
    case "location":
      return `📍 Location${m.location?.name ? `: ${m.location.name}` : ""}`;
    case "contacts":
      return "👤 Contact shared";
    case "reaction":
      return "";
    default:
      return `(${m.type || "message"} not supported yet)`;
  }
}

async function sendWaMessage(
  phoneNumberId,
  accessToken,
  to,
  templateName,
  language,
  components,
) {
  const body = {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: { name: templateName, language: { code: language || "en" } },
  };
  if (components?.length > 0) body.template.components = components;

  const res = await fetch(`${WA_API}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok)
    throw metaError("send template", data, {
      phoneNumberId,
      template: templateName,
      language,
    });
  log.info(
    "Template message ACCEPTED by Meta (waiting for sent/delivered/read)",
    {
      wamid: data?.messages?.[0]?.id,
      to,
      template: templateName,
      language,
      phoneNumberId,
    },
  );
  return data;
}

// One WhatsApp connection per tenant, set up by the owner, sends everything the
// tenant automates. The shared Nest Leads number is never used for tenant messages.
// vars are positional: they fill the chosen template's {{1}}, {{2}}... in order.
const AUTOMATIONS = {
  // Daily 09:00 IST wishes to the tenant's own TEAM (never to leads); see services/celebrationService.js.
  team_birthday: {
    label: "Team member birthday",
    vars: ["Team member name", "Company name"],
    text: ([name, company]) =>
      `Happy Birthday, ${name}! 🎂 Wishing you a great year ahead. Thank you for being part of the ${company} team.`,
  },
  team_anniversary: {
    label: "Team member marriage anniversary",
    vars: ["Team member name", "Company name"],
    text: ([name, company]) =>
      `Happy Wedding Anniversary, ${name}! 💐 Wishing you and your family happiness always. Warm wishes from ${company}.`,
  },
  quotation_sent: {
    label: "Quotation sent",
    vars: ["Client name", "Quotation no.", "Project", "Total"],
    text: ([name, no, project, total]) =>
      `Hi ${name}, your quotation ${no} for "${project}" (₹${total}) has been sent. Please check your email/download link for details. Thank you!`,
    defaultEnabled: true, // was always on before this became configurable
  },
  sales_order: {
    label: "Sales order created",
    vars: ["Client name", "Order no.", "Total"],
    text: ([name, no, total]) =>
      `Hi ${name}, your order ${no} of ₹${total} has been confirmed. Thank you!`,
  },
  purchase_order: {
    label: "Purchase order issued",
    vars: ["Vendor name", "PO no.", "Total"],
    text: ([name, no, total]) =>
      `Hi ${name}, we have issued purchase order ${no} of ₹${total}. Please confirm receipt.`,
  },
  invoice: {
    label: "Invoice created",
    vars: ["Client name", "Invoice no.", "Total"],
    text: ([name, no, total]) =>
      `Hi ${name}, your invoice ${no} of ₹${total} is ready. Thank you for your business!`,
  },
  lead_welcome: {
    label: "New lead welcome",
    vars: ["Lead name"],
    text: ([name]) =>
      `Hi ${name}, thanks for getting in touch! We have received your enquiry and will contact you shortly.`,
  },
};
exports.AUTOMATIONS = AUTOMATIONS;

// Best-effort: never throws, never blocks the caller's primary save. Sends only if the
// tenant's own WhatsApp is connected and this automation is on. With a template chosen it
// sends that (works for any contact); without one it sends plain text, which WhatsApp
// only delivers inside the contact's 24-hour window.
exports.notify = async function notify(tenantId, event, rawPhone, vars = []) {
  try {
    const def = AUTOMATIONS[event];
    const phone = formatPhone(rawPhone);
    if (!def || !phone || !tenantId) return;
    if (await optOut.isOptedOut(tenantId, phone)) return;

    const tenant = await Tenant.findById(tenantId);
    const wa = tenant?.integrations?.whatsapp;
    if (!wa?.isConnected || !wa.accessToken) return;
    const cfg = wa.automations?.[event] || {};
    if (!(cfg.enabled ?? def.defaultEnabled ?? false)) return;

    const phoneNumberId =
      wa.phoneNumbers?.length === 1
        ? wa.phoneNumbers[0].phoneNumberId
        : cfg.phoneNumberId || wa.phoneNumbers?.[0]?.phoneNumberId;
    if (!phoneNumberId) return;
    const accessToken = decrypt(wa.accessToken);

    if (cfg.templateId) {
      const t = await WhatsappTemplate.findOne({
        _id: cfg.templateId,
        tenantId,
        status: "APPROVED",
      });
      if (!t)
        return log.error("Automation template missing or not approved", {
          event,
        });
      const params = vars
        .slice(0, t.variableCount || 0)
        .map((v) => ({ type: "text", text: String(v ?? "-") }));
      await sendWaMessage(
        phoneNumberId,
        accessToken,
        phone,
        t.metaTemplateName || t.name,
        t.language,
        params.length ? [{ type: "body", parameters: params }] : [],
      );
      return true;
    }

    const res = await fetch(`${WA_API}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: phone,
        type: "text",
        text: { body: def.text(vars) },
      }),
    });
    const data = await res.json();
    if (!res.ok)
      log.error("Automation send failed", {
        event,
        message: data?.error?.message || "unknown error",
      });
    return res.ok;
  } catch (err) {
    log.error("Automation send failed", { event, message: err.message });
  }
};

// One template message to one lead for a message funnel (services/funnelService.js). Throws with a
// readable reason; returns the WhatsApp message id.
exports.sendFunnelMessage = async function sendFunnelMessage(tenantId, step, lead, preferredNumberId) {
  const tenant = await Tenant.findById(tenantId);
  const wa = tenant?.integrations?.whatsapp;
  if (!wa?.isConnected || !wa.accessToken) throw new Error("WhatsApp is not connected");
  const phone = formatPhone(lead.phone);
  if (!phone) throw new Error("Lead has no valid phone number");
  if (lead._id) await optOut.assertAllowed(tenantId, phone); // leads only; team reports always go out
  const template = await WhatsappTemplate.findOne({ _id: step.templateId, tenantId, status: "APPROVED" });
  if (!template) throw new Error("Template is missing or not approved");
  const numbers = wa.phoneNumbers || [];
  const phoneNumberId =
    numbers.length === 1
      ? numbers[0].phoneNumberId
      : numbers.find((n) => n.phoneNumberId === preferredNumberId)?.phoneNumberId || numbers[0]?.phoneNumberId;
  if (!phoneNumberId) throw new Error("No WhatsApp number is connected");
  const components = buildTemplateComponents(template, step.variableMapping || [], lead, null);
  const r = await sendWaMessage(
    phoneNumberId,
    decrypt(wa.accessToken),
    phone,
    template.metaTemplateName || template.name,
    template.language,
    components,
  );
  if (lead._id) await recordOutgoing({ tenantId, phone, text: renderTemplateText(template, components), result: r, source: "automation" });
  return r?.messages?.[0]?.id || "";
};

// One task alert to one phone, over the tenant's own connected WhatsApp. `waTemplateId` sends an approved
// Meta template (works for anyone, any time); otherwise `text` goes as plain text, which WhatsApp only
// delivers inside the contact's 24-hour window. Throws with a readable reason.
exports.sendTaskMessage = async function sendTaskMessage(tenantId, rawPhone, { text = "", waTemplateId = null, vars = [] } = {}) {
  const tenant = await Tenant.findById(tenantId);
  const wa = tenant?.integrations?.whatsapp;
  if (!wa?.isConnected || !wa.accessToken) throw new Error("WhatsApp is not connected");
  const phone = formatPhone(rawPhone);
  if (!phone) throw new Error("Not a valid phone number");
  const phoneNumberId = wa.phoneNumbers?.[0]?.phoneNumberId;
  if (!phoneNumberId) throw new Error("No WhatsApp number is connected");
  const accessToken = decrypt(wa.accessToken);

  if (waTemplateId) {
    const t = await WhatsappTemplate.findOne({ _id: waTemplateId, tenantId, status: "APPROVED" });
    if (!t) throw new Error("WhatsApp template is missing or not approved");
    const params = vars.slice(0, t.variableCount || 0).map((v) => ({ type: "text", text: String(v || "-") }));
    const r = await sendWaMessage(phoneNumberId, accessToken, phone, t.metaTemplateName || t.name, t.language, params.length ? [{ type: "body", parameters: params }] : []);
    await recordOutgoing({ tenantId, phone, text: renderTemplateText(t, params.length ? [{ type: "body", parameters: params }] : []), result: r, source: "automation" });
    return;
  }

  if (!String(text).trim()) throw new Error("Message is empty");
  const res = await fetch(`${WA_API}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ messaging_product: "whatsapp", to: phone, type: "text", text: { body: String(text).slice(0, 4000) } }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || "WhatsApp rejected the message (plain text only works within 24h of the contact's last message - use an approved template)");
  await recordOutgoing({ tenantId, phone, text, result: data, source: "automation" });
};

exports.getAutomations = asyncHandler(async (req, res) => {
  const tenant = await Tenant.findOne(getTenantQuery(req.user));
  const saved = tenant?.integrations?.whatsapp?.automations || {};
  res.json({
    success: true,
    data: Object.entries(AUTOMATIONS).map(([id, d]) => ({
      id,
      label: d.label,
      vars: d.vars,
      enabled: saved[id]?.enabled ?? d.defaultEnabled ?? false,
      templateId: saved[id]?.templateId || "",
    })),
  });
});

exports.saveAutomations = asyncHandler(async (req, res) => {
  const set = {};
  for (const [id, cfg] of Object.entries(req.body || {})) {
    if (!AUTOMATIONS[id]) continue;
    set[`integrations.whatsapp.automations.${id}`] = {
      enabled: !!cfg.enabled,
      templateId: /^[0-9a-f]{24}$/i.test(cfg.templateId || "")
        ? cfg.templateId
        : "",
    };
  }
  await Tenant.findOneAndUpdate(getTenantQuery(req.user), { $set: set });
  res.json({ success: true });
});

// Pulls every phone number under the WABA from Meta and adds the ones we don't
// have yet, so clients never have to hunt for a Phone Number ID.
async function importWabaNumbers(user, wabaId, accessToken) {
  const r = await fetch(
    `${WA_API}/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name&access_token=${accessToken}`,
  );
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  const tenant = await Tenant.findOne(getTenantQuery(user));
  const have = new Set(
    (tenant?.integrations?.whatsapp?.phoneNumbers || []).map(
      (p) => p.phoneNumberId,
    ),
  );
  const fresh = (d.data || [])
    .filter((p) => !have.has(p.id))
    .map((p) => ({
      phoneNumberId: p.id,
      label: p.verified_name || "",
      businessName: p.verified_name || "",
      phoneNumber: p.display_phone_number || "",
      addedAt: new Date(),
    }));
  if (fresh.length)
    await Tenant.updateOne(getTenantQuery(user), {
      $push: { "integrations.whatsapp.phoneNumbers": { $each: fresh } },
    });
  return fresh.length;
}

exports.syncPhoneNumbers = asyncHandler(async (req, res) => {
  const wa = await getWaBase(req.user);
  if (!wa?.wabaId) {
    res.status(400);
    throw new Error("Connect WhatsApp with your WABA ID first");
  }
  let added;
  try {
    added = await importWabaNumbers(req.user, wa.wabaId, wa.accessToken);
  } catch (err) {
    res.status(400);
    throw new Error("Could not fetch numbers from Meta: " + err.message);
  }
  res.json({ success: true, data: { added } });
});

exports.setup = asyncHandler(async (req, res) => {
  const { accessToken, wabaId } = req.body;
  if (!accessToken) {
    res.status(400);
    throw new Error("accessToken is required");
  }

  const testRes = await fetch(`${WA_API}/me?access_token=${accessToken}`);
  const testData = await testRes.json();
  if (testData.error) {
    res.status(400);
    throw new Error("Invalid access token: " + testData.error.message);
  }

  const webhookVerifyToken = crypto.randomBytes(16).toString("hex");

  await Tenant.findOneAndUpdate(
    getTenantQuery(req.user),
    {
      "integrations.whatsapp.enabled": true,
      "integrations.whatsapp.isConnected": true,
      "integrations.whatsapp.wabaId": wabaId || "",
      "integrations.whatsapp.accessToken": encrypt(accessToken),
      "integrations.whatsapp.webhookVerifyToken": webhookVerifyToken,
      "integrations.whatsapp.lastSyncAt": new Date(),
    },
    { new: true },
  );

  let added = 0;
  let warning = "";
  if (wabaId) {
    try {
      added = await importWabaNumbers(req.user, wabaId, accessToken);
    } catch (err) {
      warning =
        "Saved, but could not read numbers for this WABA ID: " + err.message;
    }
    // Without this Meta never sends this account's messages to our webhook.
    const subRes = await fetch(`${WA_API}/${wabaId}/subscribed_apps`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then((r) => r.json())
      .catch((err) => ({ error: { message: err.message } }));
    if (subRes.error)
      warning = `${warning} Could not subscribe the app to your WhatsApp account: ${subRes.error.message}`.trim();
  }

  res.json({
    success: true,
    message: "WhatsApp connected",
    data: { added, warning },
  });
});

exports.addPhoneNumber = asyncHandler(async (req, res) => {
  const { phoneNumberId, label, businessName, phoneNumber } = req.body;
  if (!phoneNumberId) {
    res.status(400);
    throw new Error("phoneNumberId is required");
  }

  const wa = (await Tenant.findOne(getTenantQuery(req.user)))?.integrations
    ?.whatsapp;
  if (!wa?.isConnected || !wa?.accessToken) {
    res.status(400);
    throw new Error("Set up access token first via /api/whatsapp/setup");
  }

  const accessToken = decrypt(wa.accessToken);

  const checkRes = await fetch(
    `${WA_API}/${phoneNumberId}?fields=display_phone_number,verified_name&access_token=${accessToken}`,
  );
  const checkData = await checkRes.json();
  if (checkData.error) {
    res.status(400);
    throw new Error("Invalid Phone Number ID: " + checkData.error.message);
  }

  if (wa.phoneNumbers?.some((p) => p.phoneNumberId === phoneNumberId)) {
    res.status(400);
    throw new Error("This phone number is already connected");
  }

  await Tenant.findOneAndUpdate(getTenantQuery(req.user), {
    $push: {
      "integrations.whatsapp.phoneNumbers": {
        phoneNumberId,
        label: label || checkData.verified_name || "",
        businessName: businessName || checkData.verified_name || "",
        phoneNumber: phoneNumber || checkData.display_phone_number || "",
        addedAt: new Date(),
      },
    },
  });

  res.json({
    success: true,
    message: "Phone number added successfully",
    data: {
      phoneNumberId,
      label: label || checkData.verified_name,
      phoneNumber: phoneNumber || checkData.display_phone_number,
    },
  });
});

exports.removePhoneNumber = asyncHandler(async (req, res) => {
  const { phoneNumberId } = req.params;
  await Tenant.findOneAndUpdate(getTenantQuery(req.user), {
    $pull: { "integrations.whatsapp.phoneNumbers": { phoneNumberId } },
  });
  res.json({ success: true, message: "Phone number removed" });
});

exports.disconnect = asyncHandler(async (req, res) => {
  await Tenant.findOneAndUpdate(getTenantQuery(req.user), {
    "integrations.whatsapp.enabled": false,
    "integrations.whatsapp.isConnected": false,
    "integrations.whatsapp.wabaId": "",
    "integrations.whatsapp.accessToken": "",
    "integrations.whatsapp.phoneNumbers": [],
  });
  res.json({ success: true, message: "WhatsApp disconnected" });
});

exports.getStatus = asyncHandler(async (req, res) => {
  const tenant = await Tenant.findOne(getTenantQuery(req.user));
  const wa = tenant?.integrations?.whatsapp || {};
  res.json({
    success: true,
    data: {
      isConnected: !!wa.isConnected,
      wabaId: wa.wabaId || "",
      webhookVerifyToken: wa.webhookVerifyToken || "",
      lastSyncAt: wa.lastSyncAt || null,
      phoneNumbers: (wa.phoneNumbers || []).map((p) => ({
        phoneNumberId: p.phoneNumberId,
        label: p.label,
        businessName: p.businessName,
        phoneNumber: p.phoneNumber,
        approvedTemplateCount: p.approvedTemplateCount || 0,
        addedAt: p.addedAt,
      })),
    },
  });
});

exports.getConfig = asyncHandler(async (req, res) => {
  const tenant = await Tenant.findOne(getTenantQuery(req.user));
  const wa = tenant?.integrations?.whatsapp || {};
  res.json({
    success: true,
    data: {
      isConfigured: !!(
        wa.isConnected &&
        wa.accessToken &&
        wa.phoneNumbers?.length > 0
      ),
      webhookVerifyToken: wa.webhookVerifyToken || "",
      appId: process.env.FACEBOOK_APP_ID || "",
      phoneNumberCount: wa.phoneNumbers?.length || 0,
    },
  });
});

exports.getTemplates = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const templates = await WhatsappTemplate.find(tenantFilter)
    .sort({ createdAt: -1 })
    .populate("createdBy", "name");
  res.json({ success: true, count: templates.length, data: templates });
});

exports.createTemplate = asyncHandler(async (req, res) => {
  const {
    name,
    displayName,
    category,
    language,
    headerType,
    headerText,
    bodyText,
    footerText,
    buttons,
    metaTemplateName,
    headerMediaId,
    headerMediaName,
    headerMediaHandle,
    exampleValues,
    notes,
  } = req.body;
  const varMatches = (bodyText || "").match(/\{\{\d+\}\}/g) || [];
  const template = await WhatsappTemplate.create({
    name,
    displayName,
    category,
    language,
    headerType,
    headerText,
    bodyText,
    footerText,
    buttons,
    metaTemplateName: metaTemplateName || name,
    headerMediaId,
    headerMediaName,
    headerMediaHandle,
    exampleValues,
    notes,
    variableCount: new Set(varMatches).size,
    tenantId: req.user.tenantId || null,
    createdBy: req.user._id,
  });
  res.status(201).json({ success: true, data: template });
});

exports.updateTemplate = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  let template = await WhatsappTemplate.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!template) {
    res.status(404);
    throw new Error("Template not found");
  }
  if (req.body.bodyText !== undefined) {
    const varMatches = (req.body.bodyText || "").match(/\{\{\d+\}\}/g) || [];
    req.body.variableCount = new Set(varMatches).size;
  }
  template = await WhatsappTemplate.findOneAndUpdate({ _id: req.params.id, ...tenantScope(req) }, safeBody(req.body), {
    new: true,
    runValidators: true,
  });
  res.json({ success: true, data: template });
});

exports.deleteTemplate = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const template = await WhatsappTemplate.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!template) {
    res.status(404);
    throw new Error("Template not found");
  }
  await template.deleteOne();
  res.json({ success: true, message: "Template deleted" });
});

exports.syncTemplates = asyncHandler(async (req, res) => {
  const wa = await getWaBase(req.user);
  if (!wa) {
    res.status(400);
    throw new Error("WhatsApp is not connected");
  }
  if (!wa.wabaId) {
    res.status(400);
    throw new Error("WABA ID not set. Please reconnect WhatsApp.");
  }

  const metaRes = await fetch(
    `${WA_API}/${wa.wabaId}/message_templates?access_token=${wa.accessToken}&fields=name,category,language,status,components,id,rejected_reason&limit=100`,
  );
  const metaData = await metaRes.json();
  if (metaData.error) throw new Error(metaData.error.message);

  const templates = metaData.data || [];
  let synced = 0;
  const tenantId = req.user.tenantId || null;

  for (const t of templates) {
    const body = t.components?.find((c) => c.type === "BODY");
    const header = t.components?.find((c) => c.type === "HEADER");
    const footer = t.components?.find((c) => c.type === "FOOTER");
    const buttons = t.components?.find((c) => c.type === "BUTTONS");
    const varMatches = (body?.text || "").match(/\{\{\d+\}\}/g) || [];

    await WhatsappTemplate.findOneAndUpdate(
      { metaTemplateName: t.name, tenantId },
      {
        name: t.name.replace(/[^a-z0-9_]/gi, "_").toLowerCase(),
        displayName: t.name,
        metaTemplateName: t.name,
        metaTemplateId: t.id || "",
        rejectedReason:
          t.rejected_reason && t.rejected_reason !== "NONE"
            ? t.rejected_reason
            : "",
        category: t.category,
        language: t.language,
        status:
          t.status === "APPROVED"
            ? "APPROVED"
            : t.status === "REJECTED"
              ? "REJECTED"
              : "PENDING",
        headerType: header?.format || "NONE",
        headerText: header?.text || "",
        bodyText: body?.text || "",
        footerText: footer?.text || "",
        buttons: (buttons?.buttons || []).map((b) => ({
          type: b.type,
          text: b.text,
          url: b.url,
          phoneNumber: b.phone_number,
        })),
        variableCount: new Set(varMatches).size,
        tenantId,
      },
      { upsert: true, new: true, runValidators: false },
    );
    synced++;
  }

  const approvedCount = templates.filter((t) => t.status === "APPROVED").length;
  await Tenant.findOneAndUpdate(getTenantQuery(req.user), {
    "integrations.whatsapp.lastSyncAt": new Date(),
  });

  res.json({
    success: true,
    message: `Synced ${synced} templates from Meta`,
    data: { synced, approved: approvedCount },
  });
});

// Template -> Meta "components" payload (same shape final-pixelate submits).
function buildMetaComponents(t) {
  const components = [];

  if (t.headerType === "TEXT" && t.headerText) {
    components.push({ type: "HEADER", format: "TEXT", text: t.headerText });
  } else if (["IMAGE", "DOCUMENT"].includes(t.headerType)) {
    components.push({
      type: "HEADER",
      format: t.headerType,
      example: { header_handle: [t.headerMediaHandle] },
    });
  }

  const body = { type: "BODY", text: t.bodyText.trim() };
  const nums = [
    ...new Set(
      (t.bodyText.match(/\{\{(\d+)\}\}/g) || []).map((m) =>
        parseInt(m.slice(2)),
      ),
    ),
  ].sort((a, b) => a - b);
  if (nums.length) {
    body.example = {
      body_text: [
        nums.map(
          (n) => (t.exampleValues?.[n - 1] || "").trim() || `sample_${n}`,
        ),
      ],
    };
  }
  components.push(body);

  if (t.footerText) components.push({ type: "FOOTER", text: t.footerText });

  if (t.buttons?.length) {
    components.push({
      type: "BUTTONS",
      buttons: t.buttons.map((b) => {
        if (b.type === "URL") return { type: "URL", text: b.text, url: b.url };
        if (b.type === "PHONE_NUMBER")
          return {
            type: "PHONE_NUMBER",
            text: b.text,
            phone_number: b.phoneNumber,
          };
        return { type: "QUICK_REPLY", text: b.text };
      }),
    });
  }
  return components;
}

exports.submitTemplate = asyncHandler(async (req, res) => {
  const wa = await getWaBase(req.user);
  if (!wa?.wabaId) {
    res.status(400);
    throw new Error("WhatsApp is not connected (WABA ID missing)");
  }
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const template = await WhatsappTemplate.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!template) {
    res.status(404);
    throw new Error("Template not found");
  }
  if (
    ["IMAGE", "DOCUMENT"].includes(template.headerType) &&
    !template.headerMediaHandle
  ) {
    res.status(400);
    throw new Error("Upload a sample header file before submitting to Meta");
  }

  const name = template.metaTemplateName || template.name;
  const metaRes = await fetch(`${WA_API}/${wa.wabaId}/message_templates`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${wa.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name,
      language: template.language || "en",
      category: template.category,
      components: buildMetaComponents(template),
    }),
  });
  const data = await metaRes.json().catch(() => ({}));

  // 2388023 = "already exists": treat as submitted; Sync Templates pulls the real status.
  const alreadyExists = data?.error?.error_subcode === 2388023;
  if (!metaRes.ok && !alreadyExists) {
    const e = data?.error || {};
    res.status(422);
    throw new Error(
      e.error_user_msg ||
        e.error_data?.details ||
        e.message ||
        "Meta rejected the template",
    );
  }

  template.status = "PENDING";
  template.metaTemplateName = name;
  template.metaTemplateId = data.id || template.metaTemplateId;
  template.submittedAt = new Date();
  template.rejectedReason = "";
  await template.save();
  res.json({
    success: true,
    message:
      "Submitted to Meta. Review takes a few hours to 2 days, then press Sync.",
    data: template,
  });
});

// Meta resumable upload -> header_handle (needed only for template submission).
async function uploadHeaderHandle(
  accessToken,
  { buffer, mimetype, originalname },
) {
  let appId = process.env.WHATSAPP_APP_ID;
  if (!appId) {
    const dbg = await (
      await fetch(
        `${WA_API}/debug_token?input_token=${accessToken}&access_token=${accessToken}`,
      )
    ).json();
    appId = dbg?.data?.app_id;
  }
  if (!appId) throw new Error("Could not determine Meta App ID");

  const q = new URLSearchParams({
    file_name: originalname,
    file_length: String(buffer.length),
    file_type: mimetype,
  });
  const session = await (
    await fetch(`${WA_API}/${appId}/uploads?${q}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  ).json();
  if (!session.id)
    throw new Error(session?.error?.message || "Upload session failed");

  const up = await (
    await fetch(`${WA_API}/${session.id}`, {
      method: "POST",
      headers: {
        Authorization: `OAuth ${accessToken}`,
        file_offset: "0",
        "Content-Type": mimetype,
      },
      body: buffer,
    })
  ).json();
  if (!up.h) throw new Error(up?.error?.message || "Header upload failed");
  return up.h;
}

exports.getCampaigns = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const campaigns = await WhatsappCampaign.find(tenantFilter)
    .sort({ createdAt: -1 })
    .populate("template", "displayName name")
    .populate("createdBy", "name")
    .select("-messages -replies");
  res.json({ success: true, count: campaigns.length, data: campaigns });
});

// Every outgoing WhatsApp message (chat replies, quotations, automations, campaigns) with its
// delivery status, plus totals for the insights cards. Query: status, source, search, days, page, limit.
exports.getMessageLogs = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);
  const since = new Date(Date.now() - days * 86400000);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);

  const [chat, campaigns, replies] = await Promise.all([
    WhatsappMessage.find({ ...tenantFilter, direction: "out", timestamp: { $gte: since } })
      .sort({ timestamp: -1 })
      .limit(5000)
      .populate("sentBy", "name")
      .lean(),
    WhatsappCampaign.find({ ...tenantFilter, createdAt: { $gte: since } })
      .select("name messages createdAt")
      .lean(),
    WhatsappMessage.countDocuments({ ...tenantFilter, direction: "in", timestamp: { $gte: since } }),
  ]);

  let rows = chat.map((m) => ({
    id: String(m._id),
    phone: m.phone,
    name: "",
    text: m.text,
    source: m.source || "chat",
    campaign: "",
    status: m.status,
    sentAt: m.timestamp,
    deliveredAt: m.deliveredAt || null,
    readAt: m.readAt || null,
    error: m.failedReason || "",
    sentBy: m.sentBy?.name || "",
  }));
  for (const c of campaigns)
    for (const m of c.messages || []) {
      if (m.status === "PENDING") continue;
      rows.push({
        id: String(m._id),
        phone: m.phone,
        name: m.leadName || "",
        text: "",
        source: "campaign",
        campaign: c.name,
        status: m.status,
        sentAt: m.sentAt || c.createdAt,
        deliveredAt: m.deliveredAt || null,
        readAt: m.readAt || null,
        error: m.failedReason || "",
        sentBy: "",
      });
    }

  const total = rows.length;
  const count = (s) => rows.filter((r) => r.status === s).length;
  const read = count("READ");
  const delivered = count("DELIVERED") + read;
  const failed = count("FAILED");
  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);
  const bySource = {};
  const byDay = {};
  for (const r of rows) {
    bySource[r.source] = (bySource[r.source] || 0) + 1;
    const d = new Date(r.sentAt).toISOString().slice(0, 10);
    byDay[d] = byDay[d] || { date: d, sent: 0, delivered: 0, read: 0, failed: 0 };
    byDay[d].sent++;
    if (r.status === "READ") byDay[d].read++;
    if (r.status === "READ" || r.status === "DELIVERED") byDay[d].delivered++;
    if (r.status === "FAILED") byDay[d].failed++;
  }
  const insights = {
    days,
    total,
    sentOnly: count("SENT"),
    delivered,
    read,
    failed,
    replies,
    deliveryRate: pct(delivered, total - failed),
    readRate: pct(read, delivered),
    failureRate: pct(failed, total),
    bySource,
    daily: Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date)),
  };

  const { status, source } = req.query;
  const q = String(req.query.search || "").trim().toLowerCase();
  if (status) rows = rows.filter((r) => r.status === String(status).toUpperCase());
  if (source) rows = rows.filter((r) => r.source === source);
  if (q)
    rows = rows.filter((r) =>
      [r.phone, r.name, r.text, r.campaign].some((v) => String(v || "").toLowerCase().includes(q)),
    );
  rows.sort((a, b) => new Date(b.sentAt) - new Date(a.sentAt));

  res.json({
    success: true,
    insights,
    total: rows.length,
    page,
    pages: Math.max(Math.ceil(rows.length / limit), 1),
    data: rows.slice((page - 1) * limit, page * limit),
  });
});

exports.getCampaign = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const campaign = await WhatsappCampaign.findOne({
    _id: req.params.id,
    ...tenantFilter,
  })
    .populate("template")
    .populate("createdBy", "name");
  if (!campaign) {
    res.status(404);
    throw new Error("Campaign not found");
  }
  res.json({ success: true, data: campaign });
});

exports.createCampaign = asyncHandler(async (req, res) => {
  const {
    name,
    templateId,
    leadIds,
    variableMapping,
    phoneNumberId,
    documentId,
  } = req.body;
  if (!name || !templateId || !leadIds?.length) {
    res.status(400);
    throw new Error("name, templateId, and leadIds are required");
  }

  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const template = await WhatsappTemplate.findOne({
    _id: templateId,
    ...tenantFilter,
  });
  if (!template) {
    res.status(404);
    throw new Error("Template not found");
  }

  const wa = await getWaBase(req.user);
  if (!wa) {
    res.status(400);
    throw new Error("WhatsApp is not connected");
  }

  const resolvedPhoneNumberId = resolvePhoneNumberId(wa, phoneNumberId);
  if (!resolvedPhoneNumberId) {
    res.status(400);
    throw new Error(
      wa.phoneNumbers.length > 1
        ? "Multiple numbers connected — please specify phoneNumberId"
        : "No phone numbers connected. Add one in Settings → WhatsApp.",
    );
  }

  let doc = null;
  let headerMedia = null;
  if (documentId) {
    doc = await loadVaultDoc(req.user, documentId);
    const misfit = checkHeaderFits(template, doc);
    if (misfit) {
      res.status(400);
      throw new Error(misfit);
    }
    headerMedia = await uploadVaultDoc(
      resolvedPhoneNumberId,
      wa.accessToken,
      doc,
    );
  }

  const leads = await Lead.find({ _id: { $in: leadIds }, ...tenantFilter });
  const messages = leads.map((lead) => ({
    lead: lead._id,
    leadName: lead.name,
    leadCompany: lead.company,
    phone: formatPhone(lead.phone),
    status: "PENDING",
  }));

  const campaign = await WhatsappCampaign.create({
    name,
    template: template._id,
    templateSnapshot: {
      name: template.name,
      displayName: template.displayName,
      bodyText: template.bodyText,
      headerText: template.headerText,
      footerText: template.footerText,
    },
    variableMapping: variableMapping || [],
    document: doc?._id || null,
    documentName: doc?.name || "",
    messages,
    totalCount: messages.length,
    status: "SENDING",
    tenantId: req.user.tenantId || null,
    createdBy: req.user._id,
    fromPhoneNumberId: resolvedPhoneNumberId,
    sentAt: new Date(),
  });

  res.status(201).json({ success: true, data: campaign });

  (async () => {
    let sentCount = 0,
      failedCount = 0;
    for (const lead of leads) {
      const phone = formatPhone(lead.phone);
      const msg = campaign.messages.find(
        (m) => String(m.lead) === String(lead._id),
      );
      if (!phone) {
        if (msg) {
          msg.status = "FAILED";
          msg.failedReason = "Invalid phone number";
        }
        failedCount++;
        continue;
      }
      if (await optOut.isOptedOut(wa.tenantId, phone)) {
        if (msg) {
          msg.status = "FAILED";
          msg.failedReason = optOut.REASON;
        }
        failedCount++;
        continue;
      }
      try {
        const components = buildTemplateComponents(
          template,
          variableMapping,
          lead,
          headerMedia,
        );
        const apiRes = await sendWaMessage(
          resolvedPhoneNumberId,
          wa.accessToken,
          phone,
          template.metaTemplateName || template.name,
          template.language,
          components,
        );
        if (msg) {
          msg.status = "SENT";
          msg.waMessageId = apiRes?.messages?.[0]?.id || "";
          msg.sentAt = new Date();
        }
        sentCount++;
      } catch (err) {
        if (msg) {
          msg.status = "FAILED";
          msg.failedReason = err.message;
        }
        failedCount++;
      }
    }
    campaign.sentCount = sentCount;
    campaign.failedCount = failedCount;
    campaign.status =
      failedCount === leads.length
        ? "FAILED"
        : sentCount > 0
          ? "COMPLETED"
          : "PARTIAL";
    await campaign.save();
  })().catch((err) =>
    log.error("Campaign send failed", {
      campaignId: campaign._id,
      message: err.message,
    }),
  );
});

// Re-sends only to people who did NOT receive the message (failed / never sent /
// sent but not delivered). DELIVERED and READ are never touched.
const RESENDABLE = ["FAILED", "PENDING", "SENT"];

exports.resendCampaign = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const campaign = await WhatsappCampaign.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!campaign) {
    res.status(404);
    throw new Error("Campaign not found");
  }
  const targets = campaign.messages.filter((m) =>
    RESENDABLE.includes(m.status),
  );
  if (!targets.length) {
    res.status(400);
    throw new Error("Everyone has already received this message");
  }

  const template = await WhatsappTemplate.findOne({
    _id: campaign.template,
    ...tenantFilter,
  });
  const wa = await getWaBase(req.user);
  const phoneNumberId =
    wa && resolvePhoneNumberId(wa, campaign.fromPhoneNumberId);
  if (!template || !phoneNumberId) {
    res.status(400);
    throw new Error(
      !template
        ? "The template of this campaign no longer exists"
        : "The WhatsApp number this campaign was sent from is not connected",
    );
  }

  let headerMedia = null;
  if (campaign.document) {
    try {
      headerMedia = await uploadVaultDoc(
        phoneNumberId,
        wa.accessToken,
        await loadVaultDoc(req.user, campaign.document),
      );
    } catch (err) {
      res.status(400);
      throw new Error(`Attached document: ${err.message}`);
    }
  }

  const claimed = await WhatsappCampaign.findOneAndUpdate(
    { _id: campaign._id, status: { $ne: "SENDING" } },
    { status: "SENDING" },
  );
  if (!claimed) {
    res.status(409);
    throw new Error("This campaign is still sending, try again in a moment");
  }

  res.json({ success: true, data: { resending: targets.length } });

  (async () => {
    for (const m of targets) {
      // A late delivery webhook may have landed since we started — never double-send.
      const stillPending = await WhatsappCampaign.exists({
        _id: campaign._id,
        messages: { $elemMatch: { _id: m._id, status: { $in: RESENDABLE } } },
      });
      if (!stillPending) continue;

      let set;
      try {
        const lead = await Lead.findOne({ _id: m.lead, ...tenantFilter });
        if (!lead) throw new Error("Lead no longer exists");
        const phone = formatPhone(lead.phone);
        if (!phone) throw new Error("Invalid phone number");
        await optOut.assertAllowed(wa.tenantId, phone);
        const apiRes = await sendWaMessage(
          phoneNumberId,
          wa.accessToken,
          phone,
          template.metaTemplateName || template.name,
          template.language,
          buildTemplateComponents(
            template,
            campaign.variableMapping,
            lead,
            headerMedia,
          ),
        );
        set = {
          status: "SENT",
          phone,
          waMessageId: apiRes?.messages?.[0]?.id || "",
          sentAt: new Date(),
          failedReason: "",
        };
      } catch (err) {
        set = { status: "FAILED", failedReason: err.message };
      }
      // Per-message atomic update: safe against webhook saves on the same doc.
      await WhatsappCampaign.updateOne(
        { _id: campaign._id },
        {
          $set: Object.fromEntries(
            Object.entries(set).map(([k, v]) => [`messages.$[m].${k}`, v]),
          ),
        },
        { arrayFilters: [{ "m._id": m._id }] },
      );
    }
  })()
    .catch((err) =>
      log.error("Campaign resend failed", {
        campaignId: campaign._id,
        message: err.message,
      }),
    )
    .finally(async () => {
      const fresh = await WhatsappCampaign.findById(campaign._id);
      if (!fresh) return;
      const n = (...s) =>
        fresh.messages.filter((x) => s.includes(x.status)).length;
      const sent = n("SENT", "DELIVERED", "READ");
      const failed = n("FAILED");
      await WhatsappCampaign.updateOne(
        { _id: campaign._id },
        {
          status:
            failed === fresh.messages.length
              ? "FAILED"
              : sent > 0
                ? "COMPLETED"
                : "PARTIAL",
          sentCount: sent,
          deliveredCount: n("DELIVERED", "READ"),
          readCount: n("READ"),
          failedCount: failed,
        },
      );
    });
});

exports.sendMessage = asyncHandler(async (req, res) => {
  const {
    leadId,
    templateId,
    variableMapping,
    messageType,
    messageText,
    phoneNumberId,
    documentId,
  } = req.body;
  if (!leadId) {
    res.status(400);
    throw new Error("leadId is required");
  }

  const wa = await getWaBase(req.user);
  if (!wa) {
    res.status(400);
    throw new Error("WhatsApp is not connected");
  }

  const resolvedPhoneNumberId = resolvePhoneNumberId(wa, phoneNumberId);
  if (!resolvedPhoneNumberId) {
    res.status(400);
    throw new Error(
      wa.phoneNumbers.length > 1
        ? "Multiple numbers connected — please specify phoneNumberId"
        : "No phone numbers connected. Add one in Settings → WhatsApp.",
    );
  }

  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const lead = await Lead.findOne({ _id: leadId, ...leadScope(req) });
  if (!lead) {
    res.status(404);
    throw new Error("Lead not found");
  }

  const phone = formatPhone(lead.phone);
  if (!phone) {
    res.status(400);
    throw new Error("Lead has no valid phone number");
  }

  const doc = documentId ? await loadVaultDoc(req.user, documentId) : null;

  let waResult;
  let sentText = "";
  if (messageType === "document" && doc) {
    // Free-form: only delivered inside the 24h window after the lead's last message.
    const media = await uploadVaultDoc(
      resolvedPhoneNumberId,
      wa.accessToken,
      doc,
    );
    const caption = (messageText || "").trim();
    const kind = doc.mimeType.startsWith("image/") ? "image" : "document";
    sentText = `${kind === "image" ? "📷" : "📄"} ${media.filename || doc.name || kind}${caption ? `\n${caption}` : ""}`;
    waResult = await postWa(resolvedPhoneNumberId, wa.accessToken, {
      to: phone,
      type: kind,
      [kind]: {
        id: media.id,
        ...(kind === "document" ? { filename: media.filename } : {}),
        ...(caption ? { caption } : {}),
      },
    });
  } else if (messageType === "text" && messageText) {
    sentText = messageText;
    waResult = await postWa(resolvedPhoneNumberId, wa.accessToken, {
      to: phone,
      type: "text",
      text: { body: messageText },
    });
  } else if (templateId) {
    const template = await WhatsappTemplate.findOne({
      _id: templateId,
      ...tenantFilter,
    });
    if (!template) {
      res.status(404);
      throw new Error("Template not found");
    }
    let headerMedia = null;
    if (doc) {
      const misfit = checkHeaderFits(template, doc);
      if (misfit) {
        res.status(400);
        throw new Error(misfit);
      }
      headerMedia = await uploadVaultDoc(
        resolvedPhoneNumberId,
        wa.accessToken,
        doc,
      );
    }
    const components = buildTemplateComponents(
      template,
      variableMapping || [],
      lead,
      headerMedia,
    );
    sentText = renderTemplateText(
      template,
      components,
      headerMedia ? `📄 ${headerMedia.filename || "Document"}` : "",
    );
    waResult = await sendWaMessage(
      resolvedPhoneNumberId,
      wa.accessToken,
      phone,
      template.metaTemplateName || template.name,
      template.language,
      components,
    );
  } else {
    res.status(400);
    throw new Error("Choose a template, type a message, or pick a document");
  }

  await recordOutgoing({
    tenantId: wa.tenantId,
    phone,
    text: sentText,
    result: waResult,
    userId: req.user._id,
  });

  res.json({
    success: true,
    data: { messageId: waResult?.messages?.[0]?.id || "" },
  });
});

// Sends the quotation PDF as the Document header of `template`. Shared by the manual send above
// and the automatic send when a quotation is approved (Settings → Quotation Approval).
async function deliverQuotation({ wa, phoneNumberId, phone, q, template, variableMapping, file, userId, tenantFilter }) {
  const resolvedPhoneNumberId = phoneNumberId;
  const fileName = `${q.number || "quotation"}.pdf`;
  const buffer =
    file ||
    (await require("../utils/quotationPdf")(
      q,
      (await Setting.findOne(tenantFilter).lean()) || {},
    ));
  const media = await uploadMediaBuffer(
    resolvedPhoneNumberId,
    wa.accessToken,
    buffer,
    "application/pdf",
    fileName,
  );
  const pseudoLead = {
    name: q.clientName,
    company: q.companyName,
    phone: q.mobile,
    location: q.address,
    requirement: q.projectTitle,
    budget: q.total,
    quotationNumber: q.number,
    total: Math.round(q.total),
  };
  const components = buildTemplateComponents(template, variableMapping, pseudoLead, media);
  const blank = components.find((c) => c.type === "body")?.parameters.findIndex((p) => !String(p.text).trim());
  if (blank >= 0) {
    // no `res` here (also used by the auto-send); the error handler reads statusCode
    throw Object.assign(new Error(`Template variable {{${blank + 1}}} is empty`), { statusCode: 400 });
  }
  const result = await sendWaMessage(
    resolvedPhoneNumberId,
    wa.accessToken,
    phone,
    template.metaTemplateName || template.name,
    template.language,
    components,
  );
  await recordOutgoing({
    tenantId: wa.tenantId,
    phone,
    text: renderTemplateText(template, components, `📄 ${fileName}`),
    result,
    userId,
    source: "quotation",
  });
  if (q.status === "Draft")
    await Quotation.updateOne({ _id: q._id }, { $set: { status: "Sent" } });
  return result;
}

// Quotation PDF as the header of a DOCUMENT-header template. The web app uploads its own PDF
// (`file`); without one (mobile) the server renders a plain one.
exports.sendQuotation = asyncHandler(async (req, res) => {
  const { quotationId, templateId, phone: rawPhone, phoneNumberId } = req.body;
  let variableMapping = [];
  try {
    variableMapping = JSON.parse(req.body.variableMapping || "[]");
  } catch {}

  const wa = await getWaBase(req.user);
  if (!wa) {
    res.status(400);
    throw new Error("WhatsApp is not connected");
  }
  const resolvedPhoneNumberId = resolvePhoneNumberId(wa, phoneNumberId);
  if (!resolvedPhoneNumberId) {
    res.status(400);
    throw new Error("Choose which WhatsApp number to send from");
  }
  const phone = formatPhone(rawPhone);
  if (!phone) {
    res.status(400);
    throw new Error("Enter a valid phone number");
  }
  const tenantFilter = tenantScope(req);
  const [q, template] = await Promise.all([
    Quotation.findOne({ _id: quotationId, ...tenantFilter }),
    WhatsappTemplate.findOne({ _id: templateId, ...tenantFilter }),
  ]);
  if (!q || !template) {
    res.status(404);
    throw new Error(!q ? "Quotation not found" : "Template not found");
  }
  const blocked = require("../utils/quotationApproval").sendBlock(q);
  if (blocked) {
    res.status(403);
    throw new Error(blocked);
  }
  if (template.headerType !== "DOCUMENT") {
    res.status(400);
    throw new Error(
      "This template has no Document header, so the PDF can't be attached. Update the template to use a Document header.",
    );
  }

  const result = await deliverQuotation({
    wa,
    phoneNumberId: resolvedPhoneNumberId,
    phone,
    q,
    template,
    variableMapping,
    file: req.file?.buffer,
    userId: req.user._id,
    tenantFilter,
  });
  res.json({
    success: true,
    data: { messageId: result?.messages?.[0]?.id || "" },
  });
});

exports.verifyWebhook = asyncHandler(async (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode !== "subscribe") return res.sendStatus(403);

  if (typeof token !== "string" || !token) return res.sendStatus(403);
  const envToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  if (envToken && safeEqual(token, envToken))
    return res.status(200).send(challenge);
  const tenant = await Tenant.findOne({
    "integrations.whatsapp.webhookVerifyToken": token,
  });
  if (tenant) return res.status(200).send(challenge);
  res.sendStatus(403);
});

exports.handleWebhook = asyncHandler(async (req, res) => {
  // Enforced as soon as WHATSAPP_APP_SECRET is configured (set it to the Meta app's secret).
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (appSecret && !validSignature(req.rawBody, req.headers["x-hub-signature-256"], appSecret))
    return res.sendStatus(403);
  res.status(200).json({ success: true });
  const body = req.body;
  // WhatsApp profile name per sender, for leads created from ad enquiries.
  const profileNames = {};
  for (const e of body?.entry || [])
    for (const ch of e.changes || [])
      for (const c of ch.value?.contacts || []) profileNames[c.wa_id] = c.profile?.name;
  log.debug("WhatsApp webhook received", { object: body?.object });
  if (body?.object !== "whatsapp_business_account") return;

  for (const entry of body.entry || []) {
    const wabaId = entry.id;
    const tenant = await Tenant.findOne({
      "integrations.whatsapp.wabaId": wabaId,
      "integrations.whatsapp.isConnected": true,
    });

    for (const change of entry.changes || []) {
      const value = change.value || {};
      log.info("Webhook change", {
        field: change.field,
        statuses: (value.statuses || []).length,
        messages: (value.messages || []).length,
      });

      // Meta approved / rejected / paused a template: update it here so the Templates tab shows it.
      if (change.field === "message_template_status_update") {
        try {
          const ev = String(value.event || "").toUpperCase();
          const reason = value.reason && value.reason !== "NONE" ? String(value.reason) : "";
          const next = { APPROVED: "APPROVED", REJECTED: "REJECTED", DISABLED: "REJECTED", PENDING: "PENDING" }[ev];
          const tenantFilter = tenant ? { tenantId: tenant._id } : {};
          const byId = value.message_template_id
            ? { metaTemplateId: String(value.message_template_id) }
            : null;
          const t =
            (byId && (await WhatsappTemplate.findOne({ ...byId, ...tenantFilter }))) ||
            (await WhatsappTemplate.findOne({ metaTemplateName: value.message_template_name, ...tenantFilter }));
          log.info("Template status update", { template: value.message_template_name, event: ev, reason });
          if (t) {
            if (next) t.status = next;
            if (value.message_template_id) t.metaTemplateId = String(value.message_template_id);
            if (ev === "APPROVED") t.rejectedReason = "";
            else if (ev === "REJECTED") t.rejectedReason = reason || "Rejected by Meta";
            else if (ev === "DISABLED") t.rejectedReason = reason || "Disabled by Meta";
            else if (["PAUSED", "FLAGGED"].includes(ev)) t.rejectedReason = `${ev === "PAUSED" ? "Paused" : "Flagged"} by Meta${reason ? `: ${reason}` : ""}`;
            await t.save();
          }
        } catch (err) {
          log.error("Template status update failed", { message: err.message });
        }
        continue;
      }

      for (const statusObj of value.statuses || []) {
        const waMessageId = statusObj.id;
        const newStatus = (statusObj.status || "").toUpperCase();
        // Delivery receipts arrive here, long after the /send call returned 200.
        // Lifecycle for one message: ACCEPTED -> SENT -> DELIVERED -> READ (or FAILED).
        const wErr = statusObj.errors?.[0];
        const base = {
          wamid: waMessageId,
          to: statusObj.recipient_id,
          phoneNumberId: value.metadata?.phone_number_id,
        };
        if (newStatus === "FAILED") {
          log.error("Message FAILED", {
            ...base,
            code: wErr?.code,
            title: wErr?.title,
            reason: WA_ERROR_REASONS[wErr?.code] || wErr?.message || "Unknown",
            metaMessage: wErr?.message,
            details: wErr?.error_data?.details,
          });
        } else {
          const label = {
            SENT: "SENT to WhatsApp servers",
            DELIVERED: "DELIVERED to phone",
            READ: "READ by recipient",
          }[newStatus];
          log.info(`Message ${label || newStatus}`, {
            ...base,
            category:
              statusObj.pricing?.category ||
              statusObj.conversation?.origin?.type,
          });
        }
        const statusMap = {
          SENT: "SENT",
          DELIVERED: "DELIVERED",
          READ: "READ",
          FAILED: "FAILED",
        };
        const statusField = statusMap[newStatus];
        if (!statusField) continue;
        const stamp = { status: statusField };
        if (statusField === "DELIVERED") stamp.deliveredAt = new Date();
        if (statusField === "READ") {
          stamp.readAt = new Date();
          stamp.deliveredAt = new Date();
        }
        if (statusField === "FAILED") {
          stamp.failedAt = new Date();
          stamp.failedReason = statusObj?.errors?.[0]?.message || "Failed";
        }
        // Receipts can arrive out of order: never move a message backwards (READ -> DELIVERED).
        const rank = { SENT: 1, DELIVERED: 2, READ: 3 };
        const filter =
          statusField === "FAILED"
            ? { waMessageId, status: { $ne: "READ" } }
            : { waMessageId, status: { $nin: Object.keys(rank).filter((k) => rank[k] > rank[statusField]) } };
        await WhatsappMessage.updateOne(filter, stamp).catch(() => {});
        try {
          const tenantFilter = tenant ? { tenantId: tenant._id } : {};
          const campaign = await WhatsappCampaign.findOne({
            "messages.waMessageId": waMessageId,
            ...tenantFilter,
          });
          if (!campaign) continue;
          const msg = campaign.messages.find(
            (m) => m.waMessageId === waMessageId,
          );
          if (!msg) continue;
          const prev = msg.status;
          msg.status = statusField;
          if (statusField === "DELIVERED") {
            msg.deliveredAt = new Date();
            if (prev !== "DELIVERED") campaign.deliveredCount++;
          }
          if (statusField === "READ") {
            msg.readAt = new Date();
            if (prev !== "READ") campaign.readCount++;
          }
          if (statusField === "FAILED") {
            msg.failedReason = statusObj?.errors?.[0]?.message || "Failed";
            if (prev !== "FAILED") {
              campaign.failedCount++;
              if (prev === "SENT")
                campaign.sentCount = Math.max(0, campaign.sentCount - 1);
            }
          }
          await campaign.save();
        } catch (err) {
          log.error("Webhook status update failed", { message: err.message });
        }
      }

      for (const incomingMsg of value.messages || []) {
        if (incomingMsg.type === "reaction") continue;
        const fromPhone = incomingMsg.from;
        const messageText = describeIncoming(incomingMsg);
        if (tenant) {
          await WhatsappMessage.updateOne(
            { waMessageId: incomingMsg.id },
            {
              $setOnInsert: {
                tenantId: tenant._id,
                phone: fromPhone,
                direction: "in",
                text: messageText,
                waMessageId: incomingMsg.id,
                timestamp: incomingMsg.timestamp
                  ? new Date(Number(incomingMsg.timestamp) * 1000)
                  : new Date(),
              },
            },
            { upsert: true },
          )
            .then(async (r) => {
              if (!r?.upsertedCount) return; // a repeat delivery of the same message
              await optOut.handleIncoming(tenant._id, fromPhone, messageText);
              const key = phoneKey(fromPhone);
              if (key) await Lead.updateMany({ tenantId: tenant._id, phoneKey: key }, { $set: { lastReplyAt: new Date() } }, { timestamps: false });
              const tail = String(fromPhone).slice(-10);
              let lead = await Lead.findOne({
                tenantId: tenant._id,
                deletedAt: null,
                // tolerate spaces/dashes in how the lead's number was typed
                phone: { $regex: `${tail.replace(/\D/g, "").split("").join("\\D*")}$` },
              })
                .select("name assignedTo")
                .lean();
              // Click-to-WhatsApp ad enquiry: Meta attaches `referral` to the first message. New number -> new lead.
              const ad = incomingMsg.referral;
              if (!lead && ad) {
                lead = await Lead.create({
                  name: profileNames[fromPhone] || `+${fromPhone}`,
                  phone: fromPhone,
                  source: "WhatsApp",
                  tenantId: tenant._id,
                  facebookAdId: ad.source_type === "ad" ? ad.source_id : null,
                  facebookAdName: ad.headline || null,
                  customFields: {
                    "Enquiry message": String(messageText || ""),
                    "Ad headline": ad.headline || "",
                    "Ad link": ad.source_url || "",
                  },
                  status: "PENDING CONTACT",
                  statusHistory: [
                    {
                      status: "PENDING CONTACT",
                      timestamp: new Date(),
                      remarks: "Enquiry from Click-to-WhatsApp ad",
                    },
                  ],
                });
              }
              // Accept / Decline on a meeting message: the host gets a meeting notification instead.
              if (await require("../services/meetingService").handleReply(tenant._id, incomingMsg)) return;
              const payload = {
                tenantId: tenant._id,
                type: "whatsapp_reply",
                title: lead ? `${lead.name} replied on WhatsApp` : `New WhatsApp message from +${fromPhone}`,
                body: String(messageText || "").slice(0, 140),
                data: { screen: "WhatsAppInbox", phone: String(fromPhone) },
              };
              if (lead?.assignedTo) require("../services/notifyService").notify([lead.assignedTo], payload);
              else require("../services/notifyService").notifyAdmins(tenant._id, payload);
            })
            .catch((err) =>
              log.error("Inbox store failed", { message: err.message }),
            );
        }
        try {
          const tenantFilter = tenant ? { tenantId: tenant._id } : {};
          const campaign = await WhatsappCampaign.findOne({
            "messages.phone": fromPhone,
            ...tenantFilter,
          }).sort({ sentAt: -1 });
          if (!campaign) continue;
          const sentMsg = campaign.messages.find((m) => m.phone === fromPhone);
          campaign.replies.push({
            lead: sentMsg?.lead,
            leadName: sentMsg?.leadName,
            phone: fromPhone,
            messageText,
            waMessageId: incomingMsg.id,
            receivedAt: new Date(),
          });
          campaign.repliedCount = (campaign.repliedCount || 0) + 1;
          await campaign.save();
        } catch (err) {
          log.error("Webhook reply handling failed", { message: err.message });
        }
      }
    }
  }
});

exports.getReplies = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const campaigns = await WhatsappCampaign.find({
    repliedCount: { $gt: 0 },
    ...tenantFilter,
  })
    .select("name replies sentAt")
    .sort({ "replies.receivedAt": -1 });
  const replies = campaigns.flatMap((c) =>
    c.replies.map((r) => ({
      campaignId: c._id,
      campaignName: c.name,
      ...r.toObject(),
    })),
  );
  replies.sort((a, b) => new Date(b.receivedAt) - new Date(a.receivedAt));
  res.json({ success: true, count: replies.length, data: replies });
});

// WhatsApp-Web style conversation list: one row per phone, both directions.
async function loadMessages(req) {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const [stored, campaigns] = await Promise.all([
    WhatsappMessage.find(tenantFilter).sort({ timestamp: 1 }).lean(),
    WhatsappCampaign.find({ repliedCount: { $gt: 0 }, ...tenantFilter })
      .select("name replies")
      .lean(),
  ]);
  const seen = new Set(stored.map((m) => m.waMessageId).filter(Boolean));
  const msgs = stored.map((m) => ({
    _id: m._id,
    phone: m.phone,
    direction: m.direction,
    text: m.text,
    status: m.status,
    timestamp: m.timestamp,
  }));
  const names = {};
  for (const c of campaigns)
    for (const r of c.replies || []) {
      if (r.leadName) names[r.phone] = r.leadName;
      if (r.waMessageId && seen.has(r.waMessageId)) continue;
      msgs.push({
        _id: r._id,
        phone: r.phone,
        direction: "in",
        text: r.messageText,
        timestamp: r.receivedAt,
      });
    }
  msgs.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  return { msgs, names, tenantFilter };
}

exports.getConversations = asyncHandler(async (req, res) => {
  const { msgs, names, tenantFilter } = await loadMessages(req);
  const byPhone = {};
  for (const m of msgs) {
    const c = (byPhone[m.phone] ||= { phone: m.phone, messages: [] });
    c.messages.push(m);
  }
  const phones = Object.keys(byPhone);
  const leads = await Lead.find({
    ...tenantFilter,
    deletedAt: null,
    phone: { $ne: "" },
  })
    .select("name phone")
    .lean();
  const leadByPhone = {};
  for (const l of leads) {
    const p = formatPhone(l.phone);
    if (p && byPhone[p]) leadByPhone[p] = l;
  }
  const data = phones
    .map((p) => {
      const c = byPhone[p];
      const lead = leadByPhone[p];
      const last = c.messages[c.messages.length - 1];
      const lastIn = [...c.messages].reverse().find((m) => m.direction === "in");
      return {
        phone: p,
        name: lead?.name || names[p] || "",
        leadId: lead?._id || null,
        messages: c.messages,
        lastMessage: last,
        lastInboundAt: lastIn?.timestamp || null,
      };
    })
    .sort(
      (a, b) =>
        new Date(b.lastMessage.timestamp) - new Date(a.lastMessage.timestamp),
    );
  res.json({ success: true, data });
});

exports.replyToConversation = asyncHandler(async (req, res) => {
  const { phone: rawPhone, text, phoneNumberId } = req.body;
  const phone = formatPhone(rawPhone);
  if (!phone || !String(text || "").trim()) {
    res.status(400);
    throw new Error("phone and text are required");
  }
  const wa = await getWaBase(req.user);
  if (!wa) {
    res.status(400);
    throw new Error("WhatsApp is not connected");
  }
  const pnid = resolvePhoneNumberId(wa, phoneNumberId);
  if (!pnid) {
    res.status(400);
    throw new Error("Specify a connected phoneNumberId");
  }
  const body = String(text).trim();
  const result = await postWa(pnid, wa.accessToken, {
    to: phone,
    type: "text",
    text: { body },
  });
  const msg = await WhatsappMessage.create({
    tenantId: wa.tenantId,
    phone,
    direction: "out",
    text: body,
    waMessageId: result?.messages?.[0]?.id,
    sentBy: req.user._id,
  });
  res.status(201).json({ success: true, data: msg });
});

exports.convertToLead = asyncHandler(async (req, res) => {
  const phone = formatPhone(req.body.phone);
  const name = String(req.body.name || "").trim();
  if (!phone) {
    res.status(400);
    throw new Error("phone is required");
  }
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const existing = (
    await Lead.find({ ...tenantFilter, deletedAt: null, phone: { $ne: "" } })
      .select("name phone")
      .lean()
  ).find((l) => formatPhone(l.phone) === phone);
  if (existing) {
    res.status(409);
    throw new Error(`Already a lead: ${existing.name}`);
  }
  const lead = await Lead.create({
    name: name || `+${phone}`,
    phone,
    source: "WhatsApp",
    tenantId: req.user.tenantId || null,
    assignedTo: req.user._id,
    status: "PENDING CONTACT",
    statusHistory: [
      {
        status: "PENDING CONTACT",
        timestamp: new Date(),
        changedBy: req.user._id,
        remarks: "Converted from WhatsApp inbox",
      },
    ],
  });
  res.status(201).json({ success: true, data: lead });
});

exports.uploadMedia = asyncHandler(async (req, res) => {
  if (!req.file) {
    res.status(400);
    throw new Error("No file uploaded");
  }
  const wa = await getWaBase(req.user);
  if (!wa || !wa.phoneNumbers.length) {
    res.status(400);
    throw new Error("WhatsApp is not connected");
  }

  const phoneNumberId = wa.phoneNumbers[0].phoneNumberId;
  const { buffer, mimetype, originalname } = req.file;
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mimetype);
  form.append("file", new Blob([buffer], { type: mimetype }), originalname);

  const uploadRes = await fetch(`${WA_API}/${phoneNumberId}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${wa.accessToken}` },
    body: form,
  });
  const data = await uploadRes.json();
  if (!uploadRes.ok) {
    res.status(400);
    throw new Error(data?.error?.message || "Media upload failed");
  }
  // Best effort: the handle is only needed to submit a template to Meta.
  let handle = "";
  try {
    handle = await uploadHeaderHandle(wa.accessToken, req.file);
  } catch (err) {
    log.warn("Header handle upload failed: " + err.message);
  }
  res.json({
    success: true,
    data: { mediaId: data.id, handle, filename: originalname, mimetype },
  });
});

exports._test = { buildTemplateComponents, checkHeaderFits };


// Called when an approver approves a quotation and "send automatically" is on. Never throws:
// returns { sent: true } or { sent: false, reason }.
exports.autoSendApprovedQuotation = async (quotation, user, auto) => {
  try {
    const tenantFilter = tenantScope({ user });
    const [q, template, wa] = await Promise.all([
      Quotation.findOne({ _id: quotation._id, ...tenantFilter }),
      WhatsappTemplate.findOne({ _id: auto.templateId, ...tenantFilter }),
      getWaBase(user),
    ]);
    if (!q) return { sent: false, reason: "quotation not found" };
    if (!template) return { sent: false, reason: "the chosen template no longer exists" };
    if (!wa) return { sent: false, reason: "WhatsApp is not connected" };
    if (template.status !== "APPROVED" || template.headerType !== "DOCUMENT")
      return { sent: false, reason: "the chosen template must be approved and have a Document header" };
    const phoneNumberId = resolvePhoneNumberId(wa, auto.phoneNumberId);
    if (!phoneNumberId) return { sent: false, reason: "no WhatsApp number to send from" };
    const phone = formatPhone(q.mobile);
    if (!phone) return { sent: false, reason: "the quotation has no valid mobile number" };
    await deliverQuotation({
      wa,
      phoneNumberId,
      phone,
      q,
      template,
      variableMapping: auto.variableMapping || [],
      file: null,
      userId: user._id,
      tenantFilter,
    });
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err.message || "send failed" };
  }
};

// ---- Meeting messages (services/meetingService.js) ----
const MEETING_TEMPLATES = [
  {
    name: "meeting_confirmation",
    displayName: "Meeting confirmation",
    bodyText: "Hi {{1}}, your meeting with {{2}} is scheduled for {{3}}. Join here: {{4}}. Please tap Accept or Decline below.",
    buttons: [
      { type: "QUICK_REPLY", text: "Accept" },
      { type: "QUICK_REPLY", text: "Decline" },
    ],
  },
  {
    name: "meeting_reminder",
    displayName: "Meeting reminder",
    bodyText: "Hi {{1}}, a reminder that your meeting with {{2}} is at {{3}}. Join here: {{4}}. See you there.",
  },
  {
    name: "meeting_change",
    displayName: "Meeting cancelled",
    bodyText: "Hi {{1}}, your meeting with {{2}} has been {{3}}. Details: {{4}}. Reply if you have questions.",
  },
];
const EXAMPLES = ["Ravi", "Acme Traders", "Mon, 5 Jan, 11:00 am", "https://meet.google.com/abc-defg-hij"];
const examplesFor = (name) => (name === "meeting_change" ? ["Ravi", "Acme Traders", "cancelled", EXAMPLES[2]] : EXAMPLES);

exports.meetingTemplateStatus = async (tenantId) => {
  const rows = await WhatsappTemplate.find({ tenantId, metaTemplateName: { $in: MEETING_TEMPLATES.map((t) => t.name) } })
    .select("metaTemplateName status rejectedReason buttons")
    .lean();
  return MEETING_TEMPLATES.map((t) => {
    const r = rows.find((x) => x.metaTemplateName === t.name);
    return {
      name: t.name,
      label: t.displayName,
      status: r?.status || "NOT CREATED",
      reason: r?.rejectedReason || "",
      // What the template must look like, shown in the setup guide.
      body: t.bodyText,
      buttons: (t.buttons || []).map((b) => b.text),
      samples: examplesFor(t.name),
      missingButtons: !!(r && t.buttons && !r.buttons?.length),
    };
  });
};

// Creates the three templates and submits any that Meta does not have yet. "Sync templates" updates status.
exports.createMeetingTemplates = async (user) => {
  const wa = await getWaBase(user);
  if (!wa?.wabaId) throw new Error("Connect WhatsApp first (WhatsApp → Setup)");
  const tenantId = user.tenantId || null;
  for (const def of MEETING_TEMPLATES) {
    let template = await WhatsappTemplate.findOne({ tenantId, metaTemplateName: def.name });
    if (template && ["APPROVED", "PENDING"].includes(template.status)) continue;
    if (!template)
      template = await WhatsappTemplate.create({
        ...def,
        metaTemplateName: def.name,
        category: "UTILITY",
        language: "en",
        exampleValues: examplesFor(def.name),
        variableCount: 4,
        tenantId,
        createdBy: user._id,
      });
    const res = await fetch(`${WA_API}/${wa.wabaId}/message_templates`, {
      method: "POST",
      headers: { Authorization: `Bearer ${wa.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: def.name, language: "en", category: "UTILITY", components: buildMetaComponents(template) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && data?.error?.error_subcode !== 2388023)
      throw new Error(data?.error?.error_user_msg || data?.error?.message || "Meta rejected the template");
    template.status = "PENDING";
    template.submittedAt = new Date();
    await template.save();
  }
};

// Throws with a readable reason when the message could not be sent.
// replyKey: put in the Accept/Decline buttons so a tap can be matched to its meeting.
exports.sendMeetingMessage = async (tenantId, name, values, lead, replyKey) => {
  const wa = (await Tenant.findById(tenantId))?.integrations?.whatsapp;
  if (!wa?.isConnected || !wa.accessToken) throw new Error("WhatsApp is not connected");
  const phone = formatPhone(lead.phone);
  if (!phone) throw new Error("Lead has no valid phone number");
  await optOut.assertAllowed(tenantId, phone);
  const template = await WhatsappTemplate.findOne({ tenantId, metaTemplateName: name, status: "APPROVED" });
  if (!template) throw new Error(`Template "${name}" is not approved yet`);
  const phoneNumberId = wa.phoneNumbers?.[0]?.phoneNumberId;
  if (!phoneNumberId) throw new Error("No WhatsApp number is connected");
  const components = [
    { type: "body", parameters: values.map((v) => ({ type: "text", text: String(v).replace(/\s+/g, " ") })) },
  ];
  (template.buttons || []).forEach((b, i) => {
    const answer = /accept/i.test(b.text) ? "accept" : /decline/i.test(b.text) ? "decline" : "";
    if (b.type === "QUICK_REPLY" && answer && replyKey)
      components.push({
        type: "button",
        sub_type: "quick_reply",
        index: String(i),
        parameters: [{ type: "payload", payload: `mtg:${replyKey}:${answer}` }],
      });
  });
  const result = await sendWaMessage(phoneNumberId, decrypt(wa.accessToken), phone, name, template.language, components);
  await recordOutgoing({ tenantId, phone, text: renderTemplateText(template, components), result, source: "meeting" });
};
