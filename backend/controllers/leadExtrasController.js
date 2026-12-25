// Duplicates, merging, files, WhatsApp opt-out and calls made from a person's own phone.
const asyncHandler = require("express-async-handler");
const mongoose = require("mongoose");
const Lead = require("../models/Lead");
const CallLog = require("../models/CallLog");
const optOut = require("../services/optOutService");
const logActivity = require("../utils/activityLogger");
const { leadScope, phoneKey } = require("../utils/leadAccess");

const fail = (res, code, message) => {
  res.status(code);
  throw new Error(message);
};
async function findLead(req, res, id = req.params.id) {
  const lead = mongoose.isValidObjectId(id) && (await Lead.findOne({ _id: id, deletedAt: null, ...leadScope(req) }));
  if (!lead) fail(res, 404, "Lead not found");
  return lead;
}

// Keeps lead :id and folds the other lead (body.from) into it. The other one goes to Trash.
const mergeLead = asyncHandler(async (req, res) => {
  const keep = await findLead(req, res);
  const from = await findLead(req, res, req.body.from);
  if (keep._id.equals(from._id)) fail(res, 400, "Choose a different lead to merge");
  if (from.status === "WON" && keep.status !== "WON")
    fail(res, 400, `"${from.name}" is already a client. Open that lead and merge this one into it instead.`);

  for (const k of ["company", "email", "location", "state", "website", "requirement", "budget", "remarks", "contactTag", "purchaseTimeline", "decisionMaker", "paymentMode", "followUpDate", "visitScheduledDate", "visitActualDate", "lastReplyAt"])
    if (!keep[k] && from[k]) keep[k] = from[k];
  if (!keep.expectedValue) keep.expectedValue = from.expectedValue;
  if (!keep.phone) keep.phone = from.phone;
  else if (phoneKey(from.phone) && phoneKey(from.phone) !== phoneKey(keep.phone)) keep.customFields.set("Other phone", from.phone);
  if (from.email && keep.email !== from.email) keep.customFields.set("Other email", from.email);
  for (const [k, v] of from.customFields || []) if (!keep.customFields.has(k)) keep.customFields.set(k, v);
  keep.interestedProducts = [...new Set([...keep.interestedProducts, ...from.interestedProducts])];
  keep.stagePath = [...new Set([...from.stagePath, ...keep.stagePath])];
  const byTime = (key) => (a, b) => new Date(a[key]) - new Date(b[key]);
  keep.statusHistory = [...from.statusHistory, ...keep.statusHistory].sort(byTime("timestamp"));
  // The newest history entry must match the lead's stage ("Edit latest update" relies on it).
  if (keep.statusHistory.at(-1)?.status !== keep.status)
    keep.statusHistory.push({ status: keep.status, timestamp: new Date(), changedBy: req.user._id, remarks: `Merged with ${from.name}` });
  keep.notes = [...from.notes, ...keep.notes].sort(byTime("addedAt"));
  keep.notes.push({ text: `Merged with ${from.name}${from.phone ? ` (${from.phone})` : ""}, source ${from.source}`, addedBy: req.user._id });
  keep.files = [...from.files, ...keep.files];
  await keep.save();

  const move = (model, field) => require(`../models/${model}`).updateMany({ [field]: from._id }, { $set: { [field]: keep._id } });
  await Promise.all([
    move("CallLog", "leadId"),
    move("Email", "leadId"),
    move("Meeting", "lead"),
    move("Task", "lead"),
    move("ImportedMail", "lead"),
    move("Client", "convertedFrom"),
    require("../models/FunnelJob").updateMany(
      { leadId: from._id, status: "pending" },
      { $set: { status: "cancelled", note: "Lead was merged" } },
    ),
  ]);
  await Lead.updateOne({ _id: from._id }, { $set: { deletedAt: new Date(), deletedBy: req.user._id, mergedInto: keep._id } });

  logActivity({
    user: req.user,
    action: "UPDATE",
    module: "Lead",
    description: `Merged lead ${from.name} into ${keep.name}`,
    targetId: keep._id,
    ip: req.ip,
  });
  res.json({ success: true, data: { _id: keep._id } });
});

const addFile = asyncHandler(async (req, res) => {
  const lead = await findLead(req, res);
  const url = String(req.body.url || "");
  // Only files uploaded through /api/upload, so a lead can't carry a link to somewhere else.
  if (!/^https?:\/\/[^\s/]+\/uploads\/[\w.-]+$/.test(url)) fail(res, 400, "Upload the file first");
  if (lead.files.length >= 50) fail(res, 400, "A lead can have up to 50 files");
  lead.files.push({ url, name: String(req.body.name || "File").trim().slice(0, 150) || "File", addedBy: req.user._id });
  await lead.save();
  await lead.populate("files.addedBy", "name");
  res.status(201).json({ success: true, data: lead.files });
});

const removeFile = asyncHandler(async (req, res) => {
  const lead = await findLead(req, res);
  const file = lead.files.id(req.params.fileId);
  if (!file) fail(res, 404, "File not found");
  const admin = ["admin", "super_admin"].includes(req.user.role);
  if (!admin && String(file.addedBy) !== String(req.user._id)) fail(res, 403, "Only the person who added it, or an admin, can remove this file");
  file.deleteOne();
  await lead.save();
  await lead.populate("files.addedBy", "name");
  res.json({ success: true, data: lead.files });
});

const setOptOut = asyncHandler(async (req, res) => {
  const lead = await findLead(req, res);
  if (!phoneKey(lead.phone)) fail(res, 400, "This lead has no valid phone number");
  if (req.body.optOut) await optOut.set(lead.tenantId, lead.phone, "staff");
  else {
    const row = await optOut.find(lead.tenantId, lead.phone);
    if (row?.by === "customer") fail(res, 400, "This person replied STOP. Messages start again only when they reply START.");
    await optOut.clear(lead.tenantId, lead.phone);
  }
  res.json({ success: true, data: { whatsappOptOut: !!req.body.optOut } });
});

// A call made from the person's own phone app, logged when they come back.
const logCall = asyncHandler(async (req, res) => {
  const lead = await findLead(req, res);
  if (!lead.tenantId) fail(res, 400, "Calls can only be logged for a company's lead");
  const picked = req.body.outcome === "picked";
  if (!picked && req.body.outcome !== "not_picked") fail(res, 400, "Choose picked or not picked");
  const conversationId = req.body.clientId ? `app:${String(req.body.clientId).slice(0, 64)}` : "";
  const saved = conversationId && (await CallLog.findOne({ tenantId: lead.tenantId, conversationId }).select("_id"));
  if (saved) return res.json({ success: true, data: { _id: saved._id } });
  const call = await CallLog.create({
    conversationId,
    tenantId: lead.tenantId,
    leadId: lead._id,
    initiatedBy: req.user._id,
    callType: "manual_in_app",
    status: picked ? "completed" : "no_answer",
    phoneNumber: lead.phone || "-",
  });
  res.status(201).json({ success: true, data: { _id: call._id } });
});

module.exports = { mergeLead, addFile, removeFile, setOptOut, logCall };
