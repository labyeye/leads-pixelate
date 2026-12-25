const WhatsappOptOut = require("../models/WhatsappOptOut");
const { phoneKey } = require("../utils/leadAccess");

const STOP = new Set(["stop", "unsubscribe", "opt out", "optout", "stop all", "stop messages", "stop message"]);
const START = new Set(["start", "subscribe", "unstop"]);
const REASON = "This person asked to stop WhatsApp messages";

const find = (tenantId, phone) => {
  const key = phoneKey(phone);
  return tenantId && key ? WhatsappOptOut.findOne({ tenantId, phoneKey: key }).lean() : null;
};
const isOptedOut = async (tenantId, phone) => !!(await find(tenantId, phone));
async function assertAllowed(tenantId, phone) {
  if (await isOptedOut(tenantId, phone)) throw Object.assign(new Error(REASON), { optedOut: true });
}

async function set(tenantId, phone, by) {
  const key = phoneKey(phone);
  if (!tenantId || !key) return;
  await WhatsappOptOut.updateOne(
    { tenantId, phoneKey: key },
    by === "customer" ? { $set: { by } } : { $setOnInsert: { by } },
    { upsert: true },
  );
}
const clear = (tenantId, phone) => WhatsappOptOut.deleteOne({ tenantId, phoneKey: phoneKey(phone) });

// Called for every incoming WhatsApp message.
async function handleIncoming(tenantId, phone, text) {
  const word = String(text || "").toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
  if (STOP.has(word)) await set(tenantId, phone, "customer");
  else if (START.has(word)) await clear(tenantId, phone);
}

module.exports = { find, isOptedOut, assertAllowed, set, clear, handleIncoming, REASON };
