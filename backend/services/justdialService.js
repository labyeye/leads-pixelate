const crypto = require("crypto");

// Justdial has no self-serve pull API — leads arrive via a webhook their
// business support team configures to call (GET or POST) at a URL we provide, once a
// seller requests API access. The exact payload shape isn't publicly
// documented and can vary by account, so mapJDLeadToModel() reads
// leniently across the field names most commonly seen in JD webhook
// samples shared by third-party CRMs, rather than assuming one fixed
// schema.

function pickField(body, candidates) {
  for (const key of candidates) {
    if (body[key] !== undefined && body[key] !== null && body[key] !== "") {
      return typeof body[key] === "string" ? body[key].trim() : body[key];
    }
  }
  return "";
}

function generateWebhookToken() {
  return crypto.randomBytes(20).toString("hex");
}

// Justdial's date and time are Indian time, sent apart ("2026-12-27" + "14:01:11") or together.
// A date without a time says nothing about the hour, so today's date means "just now".
function leadTimeOf(body) {
  const now = new Date();
  const date = String(pickField(body, ["date", "call_date", "created_at", "timestamp"]));
  const m = date.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2})?)$)?/);
  if (!m) {
    const d = date ? new Date(date) : now;
    return isNaN(d) || d > now ? now : d;
  }
  const time = m[2] || String(pickField(body, ["time"])).match(/^\d{2}:\d{2}(:\d{2})?/)?.[0];
  const today = new Date(now.getTime() + 5.5 * 36e5).toISOString().slice(0, 10);
  if (!time && m[1] === today) return now;
  const d = new Date(`${m[1]}T${time || "12:00"}+05:30`);
  return isNaN(d) || d > now ? now : d;
}

function mapJDLeadToModel(body, defaultAssignedTo) {
  const prefix = pickField(body, ["prefix"]); // Mr / Ms
  const plainName =
    pickField(body, [
      "name",
      "cust_name",
      "customer_name",
      "caller_name",
      "lead_name",
    ]) || "Justdial Caller";
  const name = prefix && plainName !== "Justdial Caller" ? `${prefix} ${plainName}` : plainName;
  const phone =
    pickField(body, [
      "mobile",
      "phone",
      "cust_mobile",
      "contact_no",
      "caller_number",
    ]) || "0000000000";
  const leadId = pickField(body, [
    "lead_id",
    "leadid",
    "id",
    "call_id",
    "enquiry_id",
  ]);
  const email =
    pickField(body, ["email", "cust_email"]) ||
    `${leadId || Date.now()}@justdial.noreply`;
  const company =
    pickField(body, ["company", "company_name", "business_name"]) ||
    "Not Provided";
  const requirement =
    pickField(body, [
      "message",
      "requirement",
      "product",
      "category",
      "enquiry",
    ]) || "Justdial enquiry";
  const city = pickField(body, ["city", "cust_city"]);
  const state = pickField(body, ["state", "cust_state"]);
  const area = pickField(body, ["area", "locality"]);
  const pincode = pickField(body, ["pincode", "pin"]);
  const validTime = leadTimeOf(body);

  return {
    name,
    company,
    phone,
    email,
    location: [area, city, pincode].filter(Boolean).join(", "),
    state,
    remarks: "",
    source: "Justdial",
    requirement,
    status: "PENDING CONTACT",
    assignedTo: defaultAssignedTo,
    justdialLeadId: leadId ? String(leadId) : undefined,
    statusHistory: [
      {
        status: "PENDING CONTACT",
        timestamp: validTime,
        remarks: "Received via Justdial webhook",
      },
    ],
    createdAt: validTime,
  };
}

module.exports = { generateWebhookToken, mapJDLeadToModel, pickField };
