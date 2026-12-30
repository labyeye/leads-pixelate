const asyncHandler = require("express-async-handler");
const { safeEqual } = require("../utils/safeEqual");
const escapeRegex = require("../utils/escapeRegex");
const { tenantScope, safeBody } = require("../utils/tenantScope");
const mongoose = require("mongoose");
const Lead = require("../models/Lead");
const Tenant = require("../models/Tenant");
const Setting = require("../models/Setting");
const SavedView = require("../models/SavedView");
const {
  syncIndiamartLeads,
  formatIMDate,
  fetchFromIndiaMART,
  mapIMLeadToModel,
  getRoundRobinAssigneeId,
  getRoundRobinFromIds,
} = require("../services/indiamartService");
const { syncTradeIndiaLeads } = require("../services/tradeindiaService");
const {
  generateWebhookToken,
  mapJDLeadToModel,
  pickField: pickJDField,
} = require("../services/justdialService");
const User = require("../models/User");
const funnels = require("../services/funnelService");
const logActivity = require("../utils/activityLogger");
const { resolvePincode } = require("../utils/pincode");
const { nextBatchAssignee } = require("../utils/leadAssignment");
const { hasPermission } = require("../middleware/checkPermission");
const { leadScope, seesOwnOnly, phoneKey } = require("../utils/leadAccess");
const { leadScore } = require("../utils/leadScore");
const { needLeadRoom } = require("../utils/planLimits");
const optOut = require("../services/optOutService");

// Fields a user without Leads "update" permission may still change: the status workflow.
// Everything else (name, phone, assignee, ...) is a lead edit and needs the permission.
const WORKFLOW_FIELDS = [
  "status",
  "remarks",
  "budget",
  "interestedProducts",
  "contactTag",
  "followUpDate",
  "visitScheduledDate",
  "visitActualDate",
  "expectedValue",
  "purchaseTimeline",
  "decisionMaker",
  "paymentMode",
  "lostReason",
  "competitor",
];

// Shows the last 4 characters only, so "Manage Connection" can confirm a key is saved without
// exposing it. `strip` optionally drops a query string first (a TradeIndia API Link can carry the
// key as a query param).
const maskSecret = (v, { strip } = {}) => {
  let s = String(v || "");
  if (strip) s = s.split("?")[0];
  if (!s) return "";
  return s.length <= 4 ? "••••" : `••••${s.slice(-4)}`;
};
const { buildTransitionMaps } = require("../utils/leadStatuses");
const { sendBulkLeadEmail } = require("../utils/emailService");
const { autoCallNewLeadIfEnabled } = require("../services/elevenLabsService");
const log = require("../utils/logger").scope("Leads");

// Tenant custom pipeline stages (Setting.customLeadStatuses) extend the
// fixed transition graph — fetch them per-request and splice them in via
// buildTransitionMaps() rather than hardcoding a single global map.
async function getTransitionMapsForTenant(tenantId) {
  const setting = await Setting.findOne({ tenantId: tenantId || null })
    .select("customLeadStatuses customLeadCategories hiddenLeadStatuses")
    .lean();
  return buildTransitionMaps(setting?.customLeadStatuses || [], {
    openFlow: true,
    customCategories: setting?.customLeadCategories || [],
    hidden: setting?.hiddenLeadStatuses || [],
  });
}

function isValidTransition(currentStatus, newStatus, VALID_TRANSITIONS) {
  if (!VALID_TRANSITIONS[currentStatus]) {
    return false;
  }
  return VALID_TRANSITIONS[currentStatus].includes(newStatus);
}

function validateMandatoryFields(
  newStatus,
  updateData,
  currentStatus,
  MANDATORY_FIELDS,
  REQUIRES_DATE,
) {
  const isSameStatus = newStatus === currentStatus;
  const required = MANDATORY_FIELDS[newStatus] || [];

  for (const field of required) {
    if (!updateData[field] || updateData[field].trim() === "") {
      return `${field.charAt(0).toUpperCase() + field.slice(1)} is required for status "${newStatus}"`;
    }
  }

  if (isSameStatus) {
    return null;
  }

  // Every lost lead needs a reason; Insights → Lost Leads is built from it.
  if (newStatus === "DROP" && !String(updateData.lostReason || "").trim()) {
    return "Lost reason is required when dropping a lead";
  }

  if (REQUIRES_DATE.includes(newStatus)) {
    if (newStatus === "VISIT SCHEDULED" && !updateData.visitScheduledDate) {
      return "Scheduled visit date is required for status 'VISIT SCHEDULED'";
    } else if (newStatus === "VISITED" && !updateData.visitActualDate) {
      return "Actual visit date is required for status 'VISITED'";
    } else if (
      !["VISIT SCHEDULED", "VISITED"].includes(newStatus) &&
      !updateData.followUpDate
    ) {
      return "Follow-up date is required for this status";
    }
  }

  return null;
}

const getLeads = asyncHandler(async (req, res) => {
  const {
    status,
    source,
    assignedTo,
    search,
    startDate,
    endDate,
    hasFollowup,
  } = req.query;

  const query = {};

  if (req.user.tenantId) {
    query.tenantId = req.user.tenantId;
  }

  if (startDate || endDate) {
    query.createdAt = {};
    if (startDate) {
      const start = new Date(startDate);
      start.setHours(0, 0, 0, 0);
      query.createdAt.$gte = start;
    }
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      query.createdAt.$lte = end;
    }
  }

  if (status) query.status = status;
  if (source) query.source = source;
  if (assignedTo) query.assignedTo = assignedTo;

  if (hasFollowup === "true") {
    query.followUpDate = { $exists: true, $ne: null };
    query.status = { $nin: ["WON", "DROP"] };
  }

  if (search) {
    query.$or = [
      { name: { $regex: escapeRegex(search), $options: "i" } },
      { company: { $regex: escapeRegex(search), $options: "i" } },
      { email: { $regex: escapeRegex(search), $options: "i" } },
      { phone: { $regex: escapeRegex(search), $options: "i" } },
    ];
  }

  if (seesOwnOnly(req.user)) {
    query.assignedTo = req.user._id;
  }

  // ?page=1&limit=500 for the lead lists; without page, everything (reports need the full history).
  // ?limit=1 alone is used by pages that only want the count.
  const size = Math.round(Number(req.query.limit)) || 0;
  const paged = Number(req.query.page) >= 1;
  const limited = paged || (size >= 1 && size <= 1000);
  const limit = Math.min(Math.max(size || 500, 1), 1000);

  const find = Lead.find(query).populate("assignedTo", "name email").sort({ createdAt: -1, _id: -1 }).lean();
  if (paged) find.skip((Math.floor(Number(req.query.page)) - 1) * limit).select("-statusHistory -notes -files -alerts");
  if (limited) find.limit(limit);
  const [leads, count] = await Promise.all([find, limited ? Lead.countDocuments(query) : null]);
  const total = count ?? leads.length;
  for (const l of leads) l.score = leadScore(l).score;

  res.json({
    success: true,
    count: total,
    total,
    pages: limited ? Math.ceil(total / limit) : 1,
    data: leads,
  });
});

const getLead = asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({ _id: req.params.id, ...leadScope(req) })
    .populate("assignedTo", "name email")
    .populate("notes.addedBy", "name")
    .populate("files.addedBy", "name")
    .populate("statusHistory.changedBy", "name");

  if (!lead || lead.deletedAt) {
    res.status(404);
    throw new Error("Lead not found");
  }

  const [duplicates, stopped] = await Promise.all([
    lead.phoneKey
      ? Lead.find({ ...leadScope(req), phoneKey: lead.phoneKey, tenantId: lead.tenantId, _id: { $ne: lead._id } })
          .select("name company phone source status createdAt assignedTo")
          .populate("assignedTo", "name")
          .limit(10)
          .lean()
      : [],
    optOut.find(lead.tenantId, lead.phone),
  ]);
  const { score, reasons } = leadScore(lead);
  res.json({
    success: true,
    data: { ...lead.toJSON(), score, scoreReasons: reasons, duplicates, whatsappOptOut: stopped ? stopped.by : "" },
  });
});

const createLead = asyncHandler(async (req, res) => {
  const {
    name,
    company,
    source,
    phone,
    email,
    website,
    requirement,
    assignedTo,
    followUpDate,
    remarks,
    budget,
    interestedProducts,
    location,
  } = req.body;

  // The same number already belongs to a lead: say who has it, and add another only when asked to.
  const key = phoneKey(phone);
  if (key && !req.body.allowDuplicate) {
    const same = await Lead.findOne({ tenantId: req.user.tenantId || null, phoneKey: key, deletedAt: null })
      .select("name status assignedTo")
      .populate("assignedTo", "name")
      .lean();
    if (same) {
      const mine = !seesOwnOnly(req.user) || String(same.assignedTo?._id) === String(req.user._id);
      return res.status(409).json({
        success: false,
        code: "DUPLICATE_LEAD",
        message: `This number is already a lead: ${same.name}${same.assignedTo?.name ? `, with ${same.assignedTo.name}` : ""}`,
        duplicateId: mine ? same._id : null,
      });
    }
  }

  await needLeadRoom(req, res);

  let resolvedLocation = location || "";
  let resolvedState = req.body.state || "";
  const pinResolved = await resolvePincode(location);
  if (pinResolved) {
    resolvedLocation = pinResolved.city;
    if (!resolvedState) resolvedState = pinResolved.state;
  }

  const lead = new Lead({
    name,
    company,
    source,
    phone,
    email,
    website,
    requirement,
    remarks,
    budget,
    interestedProducts,
    location: resolvedLocation,
    state: resolvedState,
    tenantId: req.user.tenantId || null,
    assignedTo: assignedTo || req.user._id,
    followUpDate,
    status: "PENDING CONTACT",
    statusHistory: [
      {
        status: "PENDING CONTACT",
        timestamp: new Date(),
        changedBy: req.user._id,
        remarks: remarks || "Initial creation",
      },
    ],
  });
  lead.$locals.actorId = req.user._id; // the creator isn't pinged about their own lead
  await lead.save();

  const populated = await Lead.findById(lead._id).populate(
    "assignedTo",
    "name email",
  );

  logActivity({
    user: req.user,
    action: "CREATE",
    module: "Lead",
    description: `Created lead: ${lead.name} (${lead.company || ""})`,
    targetId: lead._id,
    ip: req.ip,
  });

  // Trigger automated AI outbound call via ElevenLabs if enabled
  autoCallNewLeadIfEnabled(lead);

  res.status(201).json({
    success: true,
    data: populated,
  });
});

// When an offline change really happened; null when it was sent live (or the phone's clock is unusable).
function offlineTime(value) {
  const d = new Date(value || NaN);
  const age = Date.now() - d.getTime();
  return age > 0 && age < 7 * 864e5 ? d : null;
}

const updateLead = asyncHandler(async (req, res) => {
  let lead = await Lead.findOne({ _id: req.params.id, ...leadScope(req) });

  if (!lead || lead.deletedAt) {
    res.status(404);
    throw new Error("Lead not found");
  }

  const { clientId } = req.body;
  const at = offlineTime(req.body.clientAt);

  if (!(await hasPermission(req.user, "Leads", "update"))) {
    if (req.body.status === undefined) {
      res.status(403);
      throw new Error("You do not have permission to edit leads");
    }
    req.body = Object.fromEntries(
      WORKFLOW_FIELDS.filter((k) => k in req.body).map((k) => [k, req.body[k]]),
    );
  }

  const statusChanged = req.body.status !== undefined;

  // Status changes saved offline by the mobile app arrive later: never twice, and never over newer work.
  if (statusChanged && clientId) {
    if (lead.statusHistory.some((h) => h.clientId === String(clientId))) return res.json({ success: true, data: lead });
    const last = lead.statusHistory[lead.statusHistory.length - 1];
    if (at && last && last.timestamp > at) {
      res.status(409);
      throw new Error(`"${lead.name}" was updated by someone else while you were offline, so your change was not saved`);
    }
  }

  if (statusChanged) {
    const { VALID_TRANSITIONS, MANDATORY_FIELDS, REQUIRES_DATE } =
      await getTransitionMapsForTenant(req.user.tenantId);

    if (!isValidTransition(lead.status, req.body.status, VALID_TRANSITIONS)) {
      res.status(400);
      throw new Error(
        `Invalid status transition from "${lead.status}" to "${req.body.status}"`,
      );
    }

    const fieldError = validateMandatoryFields(
      req.body.status,
      req.body,
      lead.status,
      MANDATORY_FIELDS,
      REQUIRES_DATE,
    );
    if (fieldError) {
      res.status(400);
      throw new Error(fieldError);
    }
  }

  if (
    statusChanged &&
    [
      "1",
      "DISCUSSION",
      "DISCUSSION 1",
      "DISCUSSION 2",
      "DISCUSSION 3",
      "DISCUSSION COMPLETED",
    ].includes(req.body.status) &&
    req.body.contactTag
  ) {
    if (!["HOT", "WARM", "COLD"].includes(req.body.contactTag)) {
      res.status(400);
      throw new Error("Contact tag must be one of: HOT, WARM, COLD");
    }
  }

  if (req.body.location) {
    const pinResolved = await resolvePincode(req.body.location);
    if (pinResolved) {
      req.body.location = pinResolved.city;
      if (!req.body.state) req.body.state = pinResolved.state;
    }
  }

  const updateFields = safeBody(req.body);
  for (const k of ["statusHistory", "notes", "files", "alerts", "phoneKey", "mergedInto", "lastReplyAt", "clientId", "clientAt"])
    delete updateFields[k];

  let updateOp;

  if (statusChanged) {
    const newStagePath = lead.stagePath ? [...lead.stagePath] : [lead.status];
    if (!newStagePath.includes(req.body.status)) {
      newStagePath.push(req.body.status);
    }
    updateFields.stagePath = newStagePath;

    const newHistoryEntry = {
      ...(clientId && { clientId: String(clientId).slice(0, 64) }),
      status: req.body.status,
      timestamp: at || new Date(),
      changedBy: req.user._id,
      remarks: req.body.remarks || "",
    };

    if (req.body.budget) newHistoryEntry.budget = req.body.budget;
    if (req.body.followUpDate)
      newHistoryEntry.followUpDate = req.body.followUpDate;
    if (req.body.visitScheduledDate)
      newHistoryEntry.visitScheduledDate = req.body.visitScheduledDate;
    if (req.body.visitActualDate)
      newHistoryEntry.visitActualDate = req.body.visitActualDate;
    if (req.body.contactTag) newHistoryEntry.contactTag = req.body.contactTag;

    updateOp = {
      $set: updateFields,
      $push: { statusHistory: newHistoryEntry },
    };
  } else {
    updateOp = { $set: updateFields };
  }

  const previousAssignee = String(lead.assignedTo?._id || lead.assignedTo || "");
  lead = await Lead.findOneAndUpdate({ _id: req.params.id, ...leadScope(req) }, updateOp, {
    new: true,
    runValidators: true,
  })
    .populate("assignedTo", "name email")
    .populate("statusHistory.changedBy", "name");

  if (statusChanged) funnels.onStatusChange(req.user.tenantId, lead, lead.status);

  const newAssignee = String(lead.assignedTo?._id || lead.assignedTo || "");
  if (newAssignee && newAssignee !== previousAssignee && newAssignee !== String(req.user._id)) {
    require("../services/notifyService").notify([newAssignee], {
      tenantId: req.user.tenantId || null,
      type: "lead_assigned",
      title: "Lead assigned to you",
      body: `${lead.name}${lead.company ? ` · ${lead.company}` : ""}`,
      data: { screen: "LeadDetail", id: String(lead._id) },
    });
  }

  logActivity({
    user: req.user,
    action: statusChanged ? "STATUS_UPDATED" : "UPDATE",
    module: "Lead",
    description: statusChanged
      ? `Updated status of lead ${lead.name} to ${lead.status}${
          req.body.remarks ? ` with remark: ${req.body.remarks}` : ""
        }${req.body.contactTag ? ` [Tag: ${req.body.contactTag}]` : ""}`
      : `Updated lead: ${lead.name}`,
    targetId: lead._id,
    ip: req.ip,
  });

  res.json({
    success: true,
    data: lead,
  });
});

const bulkAssignLeads = asyncHandler(async (req, res) => {
  const { leadIds, assignedTo } = req.body;

  if (!Array.isArray(leadIds) || leadIds.length === 0) {
    res.status(400);
    throw new Error("leadIds must be a non-empty array");
  }
  if (!assignedTo) {
    res.status(400);
    throw new Error("assignedTo is required");
  }

  const tenantFilter = leadScope(req);
  const leads = await Lead.find({
    _id: { $in: leadIds },
    ...tenantFilter,
  }).select("name");

  if (leads.length === 0) {
    res.status(404);
    throw new Error("No matching leads found");
  }

  const foundIds = leads.map((l) => l._id);
  await Lead.updateMany({ _id: { $in: foundIds } }, { $set: { assignedTo } });
  if (String(assignedTo) !== String(req.user._id)) {
    require("../services/notifyService").notify([assignedTo], {
      tenantId: req.user.tenantId || null,
      type: "lead_assigned",
      title: `${foundIds.length} lead${foundIds.length > 1 ? "s" : ""} assigned to you`,
      body: foundIds.length === 1 ? leads[0].name : `${leads[0].name} and ${foundIds.length - 1} more`,
      data: { screen: "Leads" },
    });
  }

  logActivity({
    user: req.user,
    action: "UPDATE",
    module: "Lead",
    description: `Bulk reassigned ${foundIds.length} lead(s)`,
    ip: req.ip,
  });

  res.json({
    success: true,
    updatedCount: foundIds.length,
    skippedCount: leadIds.length - foundIds.length,
  });
});

const bulkUpdateStatus = asyncHandler(async (req, res) => {
  const { leadIds, status, remarks } = req.body;

  if (!Array.isArray(leadIds) || leadIds.length === 0) {
    res.status(400);
    throw new Error("leadIds must be a non-empty array");
  }
  if (!status) {
    res.status(400);
    throw new Error("status is required");
  }
  if (status === "WON") {
    res.status(400);
    throw new Error("Convert leads to clients one at a time, so each client is created correctly");
  }
  const dates = {};
  for (const k of ["followUpDate", "visitScheduledDate", "visitActualDate"]) {
    const d = new Date(req.body[k] || NaN);
    if (!Number.isNaN(d.getTime())) dates[k] = d;
  }

  const tenantFilter = leadScope(req);
  const leads = await Lead.find({ _id: { $in: leadIds }, ...tenantFilter });

  const { VALID_TRANSITIONS, MANDATORY_FIELDS, REQUIRES_DATE } =
    await getTransitionMapsForTenant(req.user.tenantId);

  const updated = [];
  const skipped = [];

  for (const lead of leads) {
    if (!isValidTransition(lead.status, status, VALID_TRANSITIONS)) {
      skipped.push({
        id: lead._id,
        name: lead.name,
        reason: `Invalid transition from "${lead.status}"`,
      });
      continue;
    }

    const fieldError = validateMandatoryFields(
      status,
      { status, remarks, lostReason: req.body.lostReason, ...dates },
      lead.status,
      MANDATORY_FIELDS,
      REQUIRES_DATE,
    );
    if (fieldError) {
      skipped.push({ id: lead._id, name: lead.name, reason: fieldError });
      continue;
    }

    const newStagePath = lead.stagePath ? [...lead.stagePath] : [lead.status];
    if (!newStagePath.includes(status)) {
      newStagePath.push(status);
    }

    await Lead.findByIdAndUpdate(lead._id, {
      $set: {
        status,
        stagePath: newStagePath,
        ...dates,
        ...(remarks && { remarks }),
        ...(status === "DROP" && {
          lostReason: String(req.body.lostReason || "").slice(0, 80),
          competitor: String(req.body.competitor || "").slice(0, 80),
        }),
      },
      $push: {
        statusHistory: {
          status,
          timestamp: new Date(),
          changedBy: req.user._id,
          remarks: remarks || "",
          ...dates,
        },
      },
    });

    updated.push(lead._id);
    funnels.onStatusChange(req.user.tenantId, lead, status);
  }

  logActivity({
    user: req.user,
    action: "STATUS_UPDATED",
    module: "Lead",
    description: `Bulk updated status of ${updated.length} lead(s) to ${status}`,
    ip: req.ip,
  });

  res.json({
    success: true,
    updatedCount: updated.length,
    skipped,
  });
});

const bulkEmailLeads = asyncHandler(async (req, res) => {
  const { leadIds, subject, message } = req.body;

  if (!Array.isArray(leadIds) || leadIds.length === 0) {
    res.status(400);
    throw new Error("leadIds must be a non-empty array");
  }
  if (!subject || !message) {
    res.status(400);
    throw new Error("subject and message are required");
  }

  const tenantFilter = leadScope(req);
  const leads = await Lead.find({
    _id: { $in: leadIds },
    ...tenantFilter,
  }).select("name email");

  const sent = [];
  const skipped = [];

  for (const lead of leads) {
    if (!lead.email) {
      skipped.push({
        id: lead._id,
        name: lead.name,
        reason: "No email on file",
      });
      continue;
    }
    try {
      await sendBulkLeadEmail({
        to: lead.email,
        subject,
        message,
        fromName: req.user?.tenantId ? undefined : "NESTLeads",
      });
      sent.push(lead._id);
    } catch (err) {
      skipped.push({ id: lead._id, name: lead.name, reason: "Failed to send" });
    }
  }

  logActivity({
    user: req.user,
    action: "UPDATE",
    module: "Lead",
    description: `Sent bulk email to ${sent.length} lead(s): "${subject}"`,
    ip: req.ip,
  });

  res.json({
    success: true,
    sentCount: sent.length,
    skipped,
  });
});

// Soft delete: the lead goes to Trash; only an owner/admin can purge it from there.
const deleteLead = asyncHandler(async (req, res) => {
  const lead = await Lead.findOneAndUpdate(
    { _id: req.params.id, deletedAt: null, ...leadScope(req) },
    { $set: { deletedAt: new Date(), deletedBy: req.user._id } },
  );

  if (!lead) {
    res.status(404);
    throw new Error("Lead not found");
  }

  logActivity({
    user: req.user,
    action: "DELETE",
    module: "Lead",
    description: `Moved lead to trash: ${lead.name} (${lead.company || ""})`,
    targetId: lead._id,
    ip: req.ip,
  });

  res.json({
    success: true,
    message: "Lead moved to trash",
  });
});

const bulkDeleteLeads = asyncHandler(async (req, res) => {
  const { leadIds } = req.body;
  if (!Array.isArray(leadIds) || leadIds.length === 0) {
    res.status(400);
    throw new Error("leadIds must be a non-empty array");
  }

  const filter = {
    _id: { $in: leadIds },
    deletedAt: null,
    ...leadScope(req),
  };
  const result = await Lead.updateMany(filter, {
    $set: { deletedAt: new Date(), deletedBy: req.user._id },
  });

  logActivity({
    user: req.user,
    action: "DELETE",
    module: "Lead",
    description: `Moved ${result.modifiedCount} lead(s) to trash (bulk)`,
    ip: req.ip,
  });

  res.json({
    success: true,
    deletedCount: result.modifiedCount,
    message: `${result.modifiedCount} lead(s) moved to trash`,
  });
});

const addNote = asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({ _id: req.params.id, ...leadScope(req) });

  if (!lead) {
    res.status(404);
    throw new Error("Lead not found");
  }

  const { clientId } = req.body;
  const text = String(req.body.text || "").trim();
  if (!text) {
    res.status(400);
    throw new Error("Write a note first");
  }
  if (!clientId || !lead.notes.some((n) => n.clientId === String(clientId))) {
    lead.notes.push({
      text,
      addedBy: req.user._id,
      addedAt: offlineTime(req.body.clientAt) || new Date(),
      ...(clientId && { clientId: String(clientId).slice(0, 64) }),
    });
    await lead.save();
  }

  const populated = await Lead.findById(lead._id)
    .populate("assignedTo", "name email")
    .populate("notes.addedBy", "name");

  logActivity({
    user: req.user,
    action: "NOTE_ADDED",
    module: "Lead",
    description: `Note added to lead by ${req.user.name}`,
    targetId: lead._id,
    ip: req.ip,
  });

  res.json({
    success: true,
    data: populated,
  });
});

// Correct the latest status change (wrong stage picked, or a typo in the remark). The lead's current
// status follows the corrected entry; nothing new is added to the history.
const editLatestStatus = asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({ _id: req.params.id, ...leadScope(req) });
  if (!lead || lead.deletedAt) {
    res.status(404);
    throw new Error("Lead not found");
  }
  const last = lead.statusHistory[lead.statusHistory.length - 1];
  if (!last) {
    res.status(400);
    throw new Error("This lead has no status change to edit");
  }
  const isAdmin = ["admin", "super_admin"].includes(req.user.role);
  if (!isAdmin && String(last.changedBy || "") !== String(req.user._id)) {
    res.status(403);
    throw new Error("Only the person who made this change, or an admin, can edit it");
  }

  const { status, remarks } = req.body || {};
  const before = last.status;
  if (status !== undefined && status !== last.status) {
    const { VALID_TRANSITIONS } = await getTransitionMapsForTenant(req.user.tenantId);
    if (!Object.prototype.hasOwnProperty.call(VALID_TRANSITIONS, status)) {
      res.status(400);
      throw new Error(`"${status}" is not a stage in your pipeline`);
    }
    if (status === "DROP" && req.body.lostReason) lead.lostReason = String(req.body.lostReason).slice(0, 80);
    if (status === "DROP" && !lead.lostReason) {
      res.status(400);
      throw new Error("Lost reason is required when dropping a lead");
    }
    last.status = status;
    lead.status = status;
    // The wrong stage is replaced in the path the lead took.
    const path = [...(lead.stagePath || [])];
    const i = path.lastIndexOf(before);
    if (i >= 0) path[i] = status;
    else path.push(status);
    lead.stagePath = path.filter((s, j) => path.indexOf(s) === j);
  }
  if (remarks !== undefined) {
    last.remarks = String(remarks).slice(0, 2000);
    lead.remarks = last.remarks;
  }
  // The same details the status modal collects can be corrected too.
  const b = req.body || {};
  if (b.budget !== undefined) {
    last.budget = String(b.budget || "").slice(0, 60);
    lead.budget = last.budget;
  }
  for (const k of ["followUpDate", "visitScheduledDate", "visitActualDate"]) {
    if (b[k] !== undefined) {
      const d = b[k] ? new Date(b[k]) : null;
      if (d && isNaN(d.getTime())) {
        res.status(400);
        throw new Error(`Invalid ${k}`);
      }
      last[k] = d || undefined;
      lead[k] = d;
    }
  }
  if (b.contactTag !== undefined) {
    if (b.contactTag && !["HOT", "WARM", "COLD"].includes(b.contactTag)) {
      res.status(400);
      throw new Error("Contact tag must be one of: HOT, WARM, COLD");
    }
    last.contactTag = b.contactTag || undefined;
    if (b.contactTag) lead.contactTag = b.contactTag;
  }
  if (Array.isArray(b.interestedProducts)) {
    lead.interestedProducts = b.interestedProducts.map(String).slice(0, 50);
  }
  if (last.status === "DROP") {
    if (b.lostReason) lead.lostReason = String(b.lostReason).slice(0, 80);
    if (b.competitor !== undefined) lead.competitor = String(b.competitor || "").slice(0, 80);
  }
  last.editedAt = new Date();
  last.editedBy = req.user._id;
  await lead.save();

  // Corrected to WON: make sure the client exists, as a normal WON would.
  if (before !== "WON" && last.status === "WON") {
    const Client = require("../models/Client");
    const exists = await Client.findOne({ convertedFrom: lead._id });
    if (!exists) {
      await Client.create({
        name: lead.name,
        company: lead.company,
        phone: lead.phone,
        email: lead.email,
        address: "Not Provided",
        businessType: "Not Specified",
        convertedFrom: lead._id,
        tenantId: lead.tenantId || req.user.tenantId || null,
        createdBy: req.user._id,
      });
    }
  }

  logActivity({
    user: req.user,
    action: "STATUS_UPDATED",
    module: "Lead",
    description:
      before !== last.status
        ? `${req.user.name} corrected status of ${lead.name} from ${before} to ${last.status}`
        : `${req.user.name} edited the remark on ${lead.name}'s ${last.status} update`,
    targetId: lead._id,
    ip: req.ip,
  });

  const populated = await Lead.findById(lead._id)
    .populate("assignedTo", "name email")
    .populate("statusHistory.changedBy", "name");
  res.json({ success: true, data: populated });
});

const convertToClient = asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({ _id: req.params.id, ...leadScope(req) });

  if (!lead) {
    res.status(404);
    throw new Error("Lead not found");
  }

  if (lead.status === "WON") {
    res.status(400);
    throw new Error("Lead is already converted");
  }

  lead.status = "WON";
  if (req.body.remarks) {
    lead.remarks = req.body.remarks;
  }
  if (!lead.statusHistory) {
    lead.statusHistory = [];
  }

  lead.statusHistory.push({
    status: "WON",
    timestamp: new Date(),
    changedBy: req.user._id,
    remarks: req.body.remarks || "Converted to client",
  });

  await lead.save();
  funnels.onStatusChange(lead.tenantId, lead, "WON");

  const clientData = {
    name: lead.name,
    company: lead.company,
    phone: lead.phone,
    email: lead.email,
    address: req.body.address || "Not Provided",
    businessType: req.body.businessType || "Not Specified",
    convertedFrom: lead._id,
    tenantId: lead.tenantId || req.user.tenantId || null,
    createdBy: req.user._id,
  };

  const Client = require("../models/Client");
  // A lead moved out of WON and back must not create a second client.
  const client =
    (await Client.findOne({ convertedFrom: lead._id })) ||
    (await Client.create(clientData));

  logActivity({
    user: req.user,
    action: "LEAD_CONVERTED",
    module: "Lead",
    description: `Lead converted to client: ${lead.name} → client #${client._id}`,
    targetId: lead._id,
    ip: req.ip,
  });

  res.status(201).json({
    success: true,
    message: "Lead converted to client successfully",
    data: { lead, client },
  });
});

const syncLogs = [];

const connectIndiamart = asyncHandler(async (req, res) => {
  const { apiKey } = req.body;
  if (!apiKey || !apiKey.trim()) {
    res.status(400);
    throw new Error("API key is required");
  }

  try {
    const now = new Date();
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const result = await fetchFromIndiaMART(
      apiKey.trim(),
      formatIMDate(oneHourAgo),
      formatIMDate(now),
    );
    if (result.CODE !== 200 && result.CODE !== 204) {
      res.status(400);
      throw new Error(result.MESSAGE || "Invalid API key");
    }
  } catch (err) {
    if (!res.headersSent) {
      res.status(400);
      throw new Error(`Could not verify API key: ${err.message}`);
    }
    throw err;
  }

  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  await Tenant.findOneAndUpdate(query, {
    "integrations.indiamart.enabled": true,
    "integrations.indiamart.apiKey": apiKey.trim(),
  });

  res.json({ success: true, message: "IndiaMART connected successfully" });
});

const disconnectIndiamart = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  await Tenant.findOneAndUpdate(query, {
    "integrations.indiamart.enabled": false,
    "integrations.indiamart.apiKey": "",
  });

  res.json({ success: true, message: "IndiaMART disconnected" });
});

const syncFromIndiamart = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  const tenant = await Tenant.findOne(query);
  const apiKey =
    process.env.INDIAMART_API_KEY ||
    tenant?.integrations?.indiamart?.apiKey ||
    null;

  if (!apiKey) {
    res.status(400);
    throw new Error(
      "IndiaMART not connected. Please add your API key from the Integrations page.",
    );
  }

  const { start_time, end_time } = req.body;
  let startTime, endTime;

  if (start_time && end_time) {
    startTime = start_time;
    endTime = end_time;
  } else {
    const now = new Date();
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    endTime = formatIMDate(now);
    startTime = formatIMDate(oneDayAgo);
  }

  const result = await syncIndiamartLeads({
    apiKey,
    tenantId: req.user.tenantId || tenant?._id || null,
    startTime,
    endTime,
    updateExisting: false,
    assigneeIds: tenant?.integrations?.indiamart?.assigneeIds || [],
    batchSize: tenant?.integrations?.indiamart?.assignBatchSize || 1,
  });

  await Tenant.findOneAndUpdate(query, {
    "integrations.indiamart.lastSync": new Date(),
  });

  const logEntry = {
    timestamp: new Date().toISOString(),
    startTime,
    endTime,
    fetched: result.fetched,
    created: result.created,
    updated: result.updated,
    skipped: result.skipped,
    errors: result.errors,
    apiStatus: result.apiResponse,
    triggeredBy: req.user.name || req.user.email,
  };
  syncLogs.unshift(logEntry);
  if (syncLogs.length > 50) syncLogs.pop();

  res.json({
    success: true,
    message: `Sync complete. ${result.created} new lead(s) imported, ${result.updated || 0} existing lead(s) updated.`,
    data: result,
  });
});

const getIndiamartSyncStatus = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  const tenant = await Tenant.findOne(query);
  const integration = tenant?.integrations?.indiamart || {};
  const connected =
    !!process.env.INDIAMART_API_KEY ||
    (integration.enabled && !!integration.apiKey);

  const leadFilter = { source: "IndiaMART" };
  if (req.user.tenantId) leadFilter.tenantId = req.user.tenantId;

  const total = await Lead.countDocuments(leadFilter);
  const lastWeek = new Date();
  lastWeek.setDate(lastWeek.getDate() - 7);
  const recentCount = await Lead.countDocuments({
    ...leadFilter,
    createdAt: { $gte: lastWeek },
  });

  res.json({
    success: true,
    data: {
      connected: connected || !!integration.mail?.enabled,
      apiKeyConfigured: connected,
      apiKeyMasked: maskSecret(integration.apiKey),
      lastSync: integration.lastSync || null,
      totalIndiamartLeads: total,
      last7DaysLeads: recentCount,
      recentSyncs: syncLogs.slice(0, 10),
      assigneeIds: integration.assigneeIds || [],
      assignBatchSize: integration.assignBatchSize || 1,
    },
  });
});

const indiamartWebhook = asyncHandler(async (req, res) => {
  // Anyone can POST here, and the leads land in a tenant's account, so require the shared secret once configured
  // (put it in the URL registered with IndiaMART: /api/leads/indiamart/webhook?key=<INDIAMART_WEBHOOK_SECRET>).
  const secret = process.env.INDIAMART_WEBHOOK_SECRET;
  if (secret && !safeEqual(req.query.key, secret)) {
    return res.status(401).json({ success: false, message: "Unauthorized" });
  }
  let records = [];
  if (Array.isArray(req.body)) {
    records = req.body;
  } else if (req.body && Array.isArray(req.body.RESPONSE)) {
    records = req.body.RESPONSE;
  } else if (
    req.body &&
    req.body.RESPONSE &&
    typeof req.body.RESPONSE === "object"
  ) {
    records = [req.body.RESPONSE];
  } else if (req.body && req.body.UNIQUE_QUERY_ID) {
    records = [req.body];
  }

  if (records.length === 0) {
    return res.status(200).json({
      success: true,
      message: "Webhook received but no valid leads found",
    });
  }

  const tenant = await Tenant.findOne({
    "integrations.indiamart.enabled": true,
    "integrations.indiamart.apiKey": { $exists: true, $ne: "" },
  });

  if (!tenant) {
    log.warn(
      "No active IndiaMART tenant found — leads created without tenantId",
    );
  }

  let createdCount = 0;

  for (const record of records) {
    if (!record.UNIQUE_QUERY_ID) continue;
    const qid = record.UNIQUE_QUERY_ID;

    try {
      const tenantFilter = tenant
        ? { tenantId: tenant._id }
        : { tenantId: null };
      const existing = await Lead.findOne({
        indiamartQueryId: qid,
        ...tenantFilter,
      });
      if (!existing) {
        const savedIds = tenant?.integrations?.indiamart?.assigneeIds || [];
        const assignToId =
          savedIds.length > 0
            ? await nextBatchAssignee({
                tenantId: tenant?._id,
                key: "indiamart",
                assigneeIds: savedIds,
                batchSize:
                  tenant?.integrations?.indiamart?.assignBatchSize || 1,
              })
            : await getRoundRobinAssigneeId(tenant?._id);
        const leadData = mapIMLeadToModel(record, assignToId);
        if (tenant) {
          leadData.tenantId = tenant._id;
        }
        await Lead.create(leadData);
        createdCount++;
      }
    } catch (err) {
      log.error("Error processing IndiaMART webhook lead", {
        qid,
        message: err.message,
      });
    }
  }

  log.info("IndiaMART webhook processed", {
    recordCount: records.length,
    created: createdCount,
  });
  res.status(200).json({
    success: true,
    message: `Processed ${records.length} records, saved ${createdCount}`,
  });
});

// ─── TradeIndia ──────────────────────────────────────────────────────────
// Pull-style, mirroring IndiaMART, but against a tenant-supplied API URL
// (see backend/services/tradeindiaService.js for why).

const connectTradeindia = asyncHandler(async (req, res) => {
  const { userId, profileId, apiKey, apiUrl } = req.body;
  if (!userId?.trim() || !apiKey?.trim() || !apiUrl?.trim()) {
    res.status(400);
    throw new Error("User ID, API Key, and API Link are all required");
  }

  try {
    // eslint-disable-next-line no-new
    new URL(apiUrl.trim());
  } catch {
    res.status(400);
    throw new Error(
      "That doesn't look like a valid URL — copy the exact API Link from TradeIndia's My Inquiry API panel.",
    );
  }

  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  await Tenant.findOneAndUpdate(query, {
    "integrations.tradeindia.enabled": true,
    "integrations.tradeindia.userId": userId.trim(),
    "integrations.tradeindia.profileId": (profileId || "").trim(),
    "integrations.tradeindia.apiKey": apiKey.trim(),
    "integrations.tradeindia.apiUrl": apiUrl.trim(),
  });

  res.json({
    success: true,
    message:
      "TradeIndia details saved. Run a sync from the Integrations page to pull in your first batch of leads and confirm it's working.",
  });
});

const disconnectTradeindia = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  await Tenant.findOneAndUpdate(query, {
    "integrations.tradeindia.enabled": false,
    "integrations.tradeindia.apiKey": "",
    "integrations.tradeindia.apiUrl": "",
  });

  res.json({ success: true, message: "TradeIndia disconnected" });
});

const syncFromTradeindia = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  const tenant = await Tenant.findOne(query);
  const ti = tenant?.integrations?.tradeindia;

  if (!ti?.enabled || !ti?.apiUrl) {
    res.status(400);
    throw new Error(
      "TradeIndia not connected. Add your API details from the Integrations page.",
    );
  }

  const result = await syncTradeIndiaLeads({
    apiUrl: ti.apiUrl,
    userId: ti.userId,
    profileId: ti.profileId,
    apiKey: ti.apiKey,
    tenantId: req.user.tenantId || tenant?._id || null,
    startDate: req.body.start_date,
    endDate: req.body.end_date,
    assigneeIds: ti.assigneeIds || [],
    batchSize: ti.assignBatchSize || 1,
    getRoundRobinFromIds,
    getRoundRobinAssigneeId,
  });

  await Tenant.findOneAndUpdate(query, {
    "integrations.tradeindia.lastSync": new Date(),
  });

  res.json({
    success: true,
    message: `Sync complete. ${result.created} new lead(s) imported, ${result.skipped} already existed.`,
    data: result,
  });
});

const getTradeindiaSyncStatus = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  const tenant = await Tenant.findOne(query);
  const integration = tenant?.integrations?.tradeindia || {};
  const connected = !!(integration.enabled && integration.apiUrl);

  const leadFilter = { source: "TradeIndia" };
  if (req.user.tenantId) leadFilter.tenantId = req.user.tenantId;

  const total = await Lead.countDocuments(leadFilter);
  const lastWeek = new Date();
  lastWeek.setDate(lastWeek.getDate() - 7);
  const recentCount = await Lead.countDocuments({
    ...leadFilter,
    createdAt: { $gte: lastWeek },
  });

  res.json({
    success: true,
    data: {
      connected,
      configured: connected,
      userId: integration.userId || "",
      profileId: integration.profileId || "",
      apiKeyMasked: maskSecret(integration.apiKey),
      apiUrlMasked: maskSecret(integration.apiUrl, { strip: true }),
      lastSync: integration.lastSync || null,
      totalTradeindiaLeads: total,
      last7DaysLeads: recentCount,
      assigneeIds: integration.assigneeIds || [],
      assignBatchSize: integration.assignBatchSize || 1,
    },
  });
});

// ─── Justdial ────────────────────────────────────────────────────────────
// No self-serve pull API — Justdial's business support team pushes leads
// to a webhook URL we hand them. "Connect" here just generates that URL.

const connectJustdial = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  const existing = await Tenant.findOne(query);
  const token =
    existing?.integrations?.justdial?.webhookToken || generateWebhookToken();

  await Tenant.findOneAndUpdate(query, {
    "integrations.justdial.enabled": true,
    "integrations.justdial.apiKey": (req.body.apiKey || "").trim(),
    "integrations.justdial.webhookToken": token,
  });

  const backendUrl =
    process.env.BACKEND_URL || "https://leads-backend.pixelatenest.com";
  res.json({
    success: true,
    message:
      "Webhook URL generated — share it with Justdial business support to activate.",
    data: { webhookUrl: `${backendUrl}/api/leads/justdial/webhook/${token}` },
  });
});

const disconnectJustdial = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  await Tenant.findOneAndUpdate(query, {
    "integrations.justdial.enabled": false,
    "integrations.justdial.webhookToken": "",
  });

  res.json({ success: true, message: "Justdial disconnected" });
});

const getJustdialStatus = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };

  const tenant = await Tenant.findOne(query);
  const integration = tenant?.integrations?.justdial || {};
  const connected = !!(integration.enabled && integration.webhookToken);

  const leadFilter = { source: "Justdial" };
  if (req.user.tenantId) leadFilter.tenantId = req.user.tenantId;

  const total = await Lead.countDocuments(leadFilter);
  const lastWeek = new Date();
  lastWeek.setDate(lastWeek.getDate() - 7);
  const recentCount = await Lead.countDocuments({
    ...leadFilter,
    createdAt: { $gte: lastWeek },
  });

  const backendUrl =
    process.env.BACKEND_URL || "https://leads-backend.pixelatenest.com";

  res.json({
    success: true,
    data: {
      connected,
      configured: connected,
      webhookUrl: connected
        ? `${backendUrl}/api/leads/justdial/webhook/${integration.webhookToken}`
        : null,
      apiKeyMasked: maskSecret(integration.apiKey),
      lastLeadAt: integration.lastLeadAt || null,
      totalJustdialLeads: total,
      last7DaysLeads: recentCount,
      assigneeIds: integration.assigneeIds || [],
      assignBatchSize: integration.assignBatchSize || 1,
    },
  });
});

const justdialWebhook = asyncHandler(async (req, res) => {
  // Justdial sends the lead as a GET (fields in the address) or a POST, depending on the account.
  const fields = { ...req.query, ...(req.body || {}) };
  const { token } = req.params;

  const tenant = await Tenant.findOne({
    "integrations.justdial.enabled": true,
    "integrations.justdial.webhookToken": token,
  });

  if (!tenant) {
    return res
      .status(404)
      .json({ success: false, message: "Unknown webhook token" });
  }

  const leadId = pickJDField(fields, [
    "lead_id",
    "leadid",
    "id",
    "call_id",
    "enquiry_id",
  ]);

  // Someone opening the link in a browser, or Justdial checking that it works.
  if (!pickJDField(fields, ["mobile", "phone", "cust_mobile", "contact_no", "caller_number", "email", "cust_email"]))
    return res.status(200).json({ success: true, message: "RECEIVED. The link works; no lead details were sent." });

  try {
    if (leadId) {
      const existing = await Lead.findOne({
        justdialLeadId: String(leadId),
        tenantId: tenant._id,
      });
      if (existing) {
        return res
          .status(200)
          .json({ success: true, message: "RECEIVED" });
      }
    }

    const savedIds = tenant.integrations?.justdial?.assigneeIds || [];
    const assignToId =
      savedIds.length > 0
        ? await nextBatchAssignee({
            tenantId: tenant._id,
            key: "justdial",
            assigneeIds: savedIds,
            batchSize: tenant.integrations?.justdial?.assignBatchSize || 1,
          })
        : await getRoundRobinAssigneeId(tenant._id);

    const leadData = mapJDLeadToModel(fields, assignToId);
    leadData.tenantId = tenant._id;
    await Lead.create(leadData);

    await Tenant.findByIdAndUpdate(tenant._id, {
      "integrations.justdial.lastLeadAt": new Date(),
    });

    res.status(200).json({ success: true, message: "RECEIVED" });
  } catch (err) {
    log.error("Justdial webhook processing failed", { message: err.message });
    // An error status, so Justdial can see it failed and send the lead again.
    res.status(500).json({ success: false, message: "Could not save the lead. Please send it again." });
  }
});

const getStatusHistoryReport = asyncHandler(async (req, res) => {
  const { period, userId, fromDate, toDate } = req.query;

  const now = new Date();
  let start, end;

  if (fromDate && toDate) {
    start = new Date(fromDate);
    start.setHours(0, 0, 0, 0);
    end = new Date(toDate);
    end.setHours(23, 59, 59, 999);
  } else {
    end = new Date(now);
    end.setHours(23, 59, 59, 999);
    start = new Date(now);
    if (period === "week") {
      start.setDate(now.getDate() - 6);
    } else if (period === "month") {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (period === "year") {
      start = new Date(now.getFullYear(), 0, 1);
    }
    start.setHours(0, 0, 0, 0);
  }

  const tenantFilter = {};
  if (req.user.tenantId) tenantFilter.tenantId = req.user.tenantId;
  if (seesOwnOnly(req.user))
    tenantFilter.assignedTo = req.user._id;

  const historyMatch = {
    "statusHistory.timestamp": { $gte: start, $lte: end },
  };
  if (userId) {
    historyMatch["statusHistory.changedBy"] = new mongoose.Types.ObjectId(
      userId,
    );
  }

  const pipeline = [
    { $match: tenantFilter },
    { $unwind: "$statusHistory" },
    { $match: historyMatch },
    {
      $lookup: {
        from: "users",
        localField: "statusHistory.changedBy",
        foreignField: "_id",
        as: "_changedByArr",
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "assignedTo",
        foreignField: "_id",
        as: "_assignedArr",
      },
    },
    {
      $project: {
        _id: 0,
        leadId: "$_id",
        leadName: "$name",
        leadCompany: "$company",
        leadPhone: "$phone",
        currentStatus: "$status",
        changedToStatus: "$statusHistory.status",
        timestamp: "$statusHistory.timestamp",
        remarks: "$statusHistory.remarks",
        changedBy: { $arrayElemAt: ["$_changedByArr.name", 0] },
        changedById: "$statusHistory.changedBy",
        assignedTo: { $arrayElemAt: ["$_assignedArr.name", 0] },
      },
    },
    { $sort: { timestamp: -1 } },
  ];

  const results = await Lead.aggregate(pipeline);

  res.json({ success: true, count: results.length, data: results });
});

const clampBatchSize = (v) =>
  Math.max(1, Math.min(1000, Math.round(Number(v)) || 1));

const updateIndiamartSettings = asyncHandler(async (req, res) => {
  const { assigneeIds, batchSize } = req.body;
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };
  await Tenant.findOneAndUpdate(query, {
    "integrations.indiamart.assigneeIds": Array.isArray(assigneeIds)
      ? assigneeIds
      : [],
    ...(batchSize !== undefined
      ? { "integrations.indiamart.assignBatchSize": clampBatchSize(batchSize) }
      : {}),
  });
  res.json({ success: true, message: "IndiaMART settings updated" });
});

const updateTradeindiaSettings = asyncHandler(async (req, res) => {
  const { assigneeIds, batchSize } = req.body;
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };
  await Tenant.findOneAndUpdate(query, {
    "integrations.tradeindia.assigneeIds": Array.isArray(assigneeIds)
      ? assigneeIds
      : [],
    ...(batchSize !== undefined
      ? { "integrations.tradeindia.assignBatchSize": clampBatchSize(batchSize) }
      : {}),
  });
  res.json({ success: true, message: "TradeIndia settings updated" });
});

const updateJustdialSettings = asyncHandler(async (req, res) => {
  const { assigneeIds, batchSize } = req.body;
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };
  await Tenant.findOneAndUpdate(query, {
    "integrations.justdial.assigneeIds": Array.isArray(assigneeIds)
      ? assigneeIds
      : [],
    ...(batchSize !== undefined
      ? { "integrations.justdial.assignBatchSize": clampBatchSize(batchSize) }
      : {}),
  });
  res.json({ success: true, message: "Justdial settings updated" });
});

const importLeads = asyncHandler(async (req, res) => {
  const { leads } = req.body;
  if (!Array.isArray(leads) || leads.length === 0) {
    res.status(400);
    throw new Error("No leads provided");
  }

  // Drop fully blank rows (e.g. trailing/hidden rows from Excel exports)
  const nonBlankLeads = leads.filter((row) =>
    Object.values(row || {}).some((v) => String(v ?? "").trim() !== ""),
  );
  if (nonBlankLeads.length === 0) {
    res.status(400);
    throw new Error("No leads provided");
  }

  const SOURCES = Lead.schema.path("source").enumValues;
  const sourceOf = (v) => SOURCES.find((x) => x.toLowerCase() === String(v || "").trim().toLowerCase());
  const defaultSource = sourceOf(req.body.source) || "Manual";

  // Who gets them: the chosen people in turn, else whoever is importing. People who only see their own
  // leads can import only for themselves.
  let owners = [];
  if (Array.isArray(req.body.assigneeIds) && req.body.assigneeIds.length && !seesOwnOnly(req.user)) {
    const ids = req.body.assigneeIds.map(String).filter((v) => mongoose.isValidObjectId(v));
    owners = (await User.find({ _id: { $in: ids }, status: "active", ...tenantScope(req) }).select("_id").lean()).map((u) => u._id);
    if (!owners.length) {
      res.status(400);
      throw new Error("None of the chosen people are active in your team");
    }
  }

  const allDocs = nonBlankLeads.map((row) => ({
    name: (row.name || "").trim(),
    company: (row.company || "").trim(),
    phone: (row.phone || "").toString().trim(),
    phoneKey: phoneKey(row.phone),
    email: (row.email || "").toString().trim().toLowerCase(),
    requirement: (row.requirement || "").trim(),
    remarks: (row.remarks || "").trim(),
    budget: (row.budget || "").toString().trim(),
    location: (row.location || "").trim(),
    state: (row.state || "").trim(),
    website: (row.website || "").toString().trim(),
    source: sourceOf(row.source) || defaultSource,
    tenantId: req.user.tenantId || null,
    assignedTo: req.user._id,
    status: "PENDING CONTACT",
    statusHistory: [
      {
        status: "PENDING CONTACT",
        timestamp: new Date(),
        changedBy: req.user._id,
        remarks: "Imported via Excel",
      },
    ],
  }));

  const invalid = allDocs.map((d, i) => (!d.name ? i + 1 : null)).filter(Boolean);
  if (invalid.length > 0) {
    res.status(400);
    throw new Error(
      `Rows missing required fields (Name): ${invalid.join(", ")}`,
    );
  }

  // Leave out numbers that are already leads, or appear twice in the file.
  const keys = [...new Set(allDocs.map((d) => d.phoneKey).filter(Boolean))];
  const seen = new Set(
    await Lead.distinct("phoneKey", { tenantId: req.user.tenantId || null, deletedAt: null, phoneKey: { $in: keys } }),
  );
  const docs = allDocs.filter((d) => {
    if (!d.phoneKey) return true;
    if (seen.has(d.phoneKey)) return false;
    seen.add(d.phoneKey);
    return true;
  });
  const duplicates = allDocs.length - docs.length;
  if (docs.length) await needLeadRoom(req, res, docs.length);
  if (owners.length) docs.forEach((d, n) => (d.assignedTo = owners[n % owners.length]));

  const inserted = docs.length ? await Lead.insertMany(docs, { ordered: false }) : [];
  res.json({
    success: true,
    count: inserted.length,
    duplicates,
    message:
      `${inserted.length} leads imported` + (duplicates ? `, ${duplicates} skipped because the number is already a lead` : ""),
  });

  // insertMany skips the "new lead" hooks: one message per person instead of one per lead.
  const perOwner = new Map();
  for (const l of inserted) perOwner.set(String(l.assignedTo), (perOwner.get(String(l.assignedTo)) || 0) + 1);
  for (const [owner, n] of perOwner)
    if (owner !== String(req.user._id))
      require("../services/notifyService").notify([owner], {
        tenantId: req.user.tenantId || null,
        type: "lead_assigned",
        title: `${n} imported lead${n > 1 ? "s" : ""} assigned to you`,
        body: "Open Leads to start calling.",
        data: { screen: "Leads" },
      });
  if (req.body.sendWelcome === true && req.user.tenantId)
    (async () => {
      for (const l of inserted) {
        await funnels.enroll(req.user.tenantId, "lead_created", l);
        await require("./whatsappController").notify(req.user.tenantId, "lead_welcome", l.phone, [l.name]);
      }
    })().catch((e) => log.error("Import welcome failed", { message: e.message }));
});

const getLeadColumnPreferences = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };
  const tenant = await Tenant.findOne(query).select("leadsTableColumns");
  res.json({ success: true, data: tenant?.leadsTableColumns || {} });
});

const updateLeadColumnPreferences = asyncHandler(async (req, res) => {
  const { columns } = req.body;
  if (!columns || typeof columns !== "object" || Array.isArray(columns)) {
    res.status(400);
    throw new Error("columns must be an object of columnId -> boolean");
  }
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };
  const tenant = await Tenant.findOneAndUpdate(
    query,
    { leadsTableColumns: columns },
    { new: true },
  ).select("leadsTableColumns");
  if (!tenant) {
    res.status(404);
    throw new Error("Tenant not found");
  }
  res.json({ success: true, data: tenant.leadsTableColumns || {} });
});

const resolveTenantId = async (req) => {
  if (req.user.tenantId) return req.user.tenantId;
  const tenant = await Tenant.findOne({ ownerUser: req.user._id }).select(
    "_id",
  );
  return tenant?._id || null;
};

const getSavedViews = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const views = tenantId ? await SavedView.find({ tenantId }).sort("name") : [];
  res.json({ success: true, data: views });
});

const createSavedView = asyncHandler(async (req, res) => {
  const { name, filters } = req.body;
  if (!name || typeof name !== "string" || !name.trim()) {
    res.status(400);
    throw new Error("View name is required");
  }
  const tenantId = await resolveTenantId(req);
  if (!tenantId) {
    res.status(404);
    throw new Error("Tenant not found");
  }
  const view = await SavedView.create({
    tenantId,
    name: name.trim(),
    filters: filters && typeof filters === "object" ? filters : {},
    createdBy: req.user._id,
  });
  res.status(201).json({ success: true, data: view });
});

const updateSavedView = asyncHandler(async (req, res) => {
  const { name, filters } = req.body;
  const tenantId = await resolveTenantId(req);
  const update = {};
  if (name !== undefined) {
    if (typeof name !== "string" || !name.trim()) {
      res.status(400);
      throw new Error("View name is required");
    }
    update.name = name.trim();
  }
  if (filters !== undefined) {
    if (typeof filters !== "object" || Array.isArray(filters)) {
      res.status(400);
      throw new Error("filters must be an object");
    }
    update.filters = filters;
  }
  const view = await SavedView.findOneAndUpdate(
    { _id: req.params.viewId, tenantId },
    update,
    { new: true },
  );
  if (!view) {
    res.status(404);
    throw new Error("Saved view not found");
  }
  res.json({ success: true, data: view });
});

const deleteSavedView = asyncHandler(async (req, res) => {
  const tenantId = await resolveTenantId(req);
  const view = await SavedView.findOneAndDelete({
    _id: req.params.viewId,
    tenantId,
  });
  if (!view) {
    res.status(404);
    throw new Error("Saved view not found");
  }
  res.json({ success: true, data: {} });
});

module.exports = {
  editLatestStatus,
  bulkDeleteLeads,
  getLeads,
  getLead,
  createLead,
  importLeads,
  updateLead,
  deleteLead,
  bulkAssignLeads,
  bulkUpdateStatus,
  bulkEmailLeads,
  addNote,
  convertToClient,
  connectIndiamart,
  disconnectIndiamart,
  syncFromIndiamart,
  getIndiamartSyncStatus,
  indiamartWebhook,
  connectTradeindia,
  disconnectTradeindia,
  syncFromTradeindia,
  getTradeindiaSyncStatus,
  connectJustdial,
  disconnectJustdial,
  getJustdialStatus,
  justdialWebhook,
  getStatusHistoryReport,
  updateIndiamartSettings,
  updateTradeindiaSettings,
  updateJustdialSettings,
  getLeadColumnPreferences,
  updateLeadColumnPreferences,
  getSavedViews,
  createSavedView,
  updateSavedView,
  deleteSavedView,
};
