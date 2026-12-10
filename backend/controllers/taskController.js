const asyncHandler = require("express-async-handler");
const dns = require("dns").promises;
const net = require("net");
const Task = require("../models/Task");
const User = require("../models/User");
const Tenant = require("../models/Tenant");
const WhatsappTemplate = require("../models/WhatsappTemplate");
const escapeRegex = require("../utils/escapeRegex");
const { tenantScope } = require("../utils/tenantScope");
const { encrypt } = require("../utils/encryption");
const { VARIABLES, LIBRARY } = require("../utils/taskTemplates");
const logActivity = require("../utils/activityLogger");
const { notify } = require("../services/notifyService");
const alerts = require("../services/taskAlertService");

const isAdmin = (u) => ["super_admin", "admin"].includes(u.role);
const ids = (arr) => (arr || []).map((a) => String(a?._id || a));
const MAX_ALERTS = 10;
const MAX_ATTACHMENTS = 30;
const URL_RE = /^https?:\/\/[^\s]+$/i;

// Admins see the whole tenant; everyone else sees tasks they created or are assigned to.
const visible = (req) => {
  const base = tenantScope(req);
  if (isAdmin(req.user)) return base;
  return { ...base, $or: [{ assignees: req.user._id }, { createdBy: req.user._id }] };
};

const populateTask = (q) =>
  q
    .populate("assignees", "name email phone")
    .populate("createdBy", "name")
    .populate("client", "name company email phone")
    .populate("lead", "name company email phone");

// Only these fields can be set from a request; tenantId/createdBy/completedAt come from the server.
function pickTaskBody(b = {}) {
  const out = {};
  if (b.title !== undefined) out.title = String(b.title).trim().slice(0, 200);
  if (b.description !== undefined) out.description = String(b.description).slice(0, 10000);
  if (b.status !== undefined) out.status = b.status;
  if (b.priority !== undefined) out.priority = b.priority;
  if (b.startDate !== undefined) out.startDate = b.startDate || null;
  if (b.dueDate !== undefined) out.dueDate = b.dueDate || null;
  if (b.tags !== undefined) out.tags = [...new Set((b.tags || []).map((t) => String(t).trim().slice(0, 30)).filter(Boolean))].slice(0, 20);
  if (b.checklist !== undefined) out.checklist = (b.checklist || []).filter((i) => i?.text?.trim()).map((i) => ({ text: String(i.text).slice(0, 300), done: !!i.done })).slice(0, 100);
  if (b.client !== undefined) out.client = b.client || null;
  if (b.lead !== undefined) out.lead = b.lead || null;
  if (b.assignees !== undefined) out.assignees = b.assignees || [];
  if (b.attachments !== undefined) {
    out.attachments = (b.attachments || []).slice(0, MAX_ATTACHMENTS).map((a) => ({
      ...(a._id ? { _id: a._id } : {}),
      kind: a.kind,
      name: String(a.name || "").slice(0, 200),
      url: a.url || "",
      note: a.note || "",
      size: Number(a.size) || 0,
    }));
  }
  if (b.alerts !== undefined) out.alerts = (b.alerts || []).slice(0, MAX_ALERTS);
  return out;
}

// Links/uploads end up in href/src, so only http(s) is accepted (never javascript: or data:).
function checkAttachments(res, list) {
  for (const a of list || []) {
    if (a.kind === "note") continue;
    if (!URL_RE.test(a.url || "")) {
      res.status(400);
      throw new Error(`"${a.name || "Reference"}" needs a valid http(s) link or an uploaded file`);
    }
  }
}

async function checkRefs(req, res, body) {
  const tenant = tenantScope(req);
  if (body.assignees?.length) {
    const n = await User.countDocuments({ _id: { $in: body.assignees }, ...tenant });
    if (n !== new Set(body.assignees.map(String)).size) {
      res.status(400);
      throw new Error("One or more assignees are not in your team");
    }
  }
  if (body.client) {
    if (!(await require("../models/Client").exists({ _id: body.client, ...tenant }))) {
      res.status(400);
      throw new Error("Client not found");
    }
  }
  if (body.lead) {
    if (!(await require("../models/Lead").exists({ _id: body.lead, ...tenant }))) {
      res.status(400);
      throw new Error("Lead not found");
    }
  }
}

const notifyAssigned = (task, userIds, actor) => {
  const targets = userIds.filter((id) => String(id) !== String(actor._id));
  if (!targets.length) return;
  notify(targets, {
    tenantId: task.tenantId,
    type: "task_assigned",
    title: "New task assigned to you",
    body: task.title,
    data: { screen: "Tasks", id: String(task._id) },
  });
};

/* ---------- tasks ---------- */

exports.getTasks = asyncHandler(async (req, res) => {
  const { status, priority, assignee, search, due, client, lead, from, to, limit = 300 } = req.query;
  const q = visible(req);
  const and = [];
  if (status) q.status = status;
  if (priority) q.priority = priority;
  if (assignee === "me") and.push({ assignees: req.user._id });
  else if (assignee) and.push({ assignees: assignee });
  if (client) q.client = client;
  if (lead) q.lead = lead;
  if (search) {
    const rx = { $regex: escapeRegex(String(search)), $options: "i" };
    and.push({ $or: [{ title: rx }, { description: rx }, { tags: rx }] });
  }
  const now = new Date();
  const sod = new Date(now);
  sod.setHours(0, 0, 0, 0);
  const eod = new Date(now);
  eod.setHours(23, 59, 59, 999);
  if (due === "overdue") Object.assign(q, { dueDate: { $lt: now }, status: { $ne: "done" } });
  if (due === "today") q.dueDate = { $gte: sod, $lte: eod };
  if (due === "week") q.dueDate = { $gte: now, $lte: new Date(Date.now() + 7 * 86400000) };
  // Calendar window: tasks whose due date falls in [from, to).
  if (from || to) {
    const range = {};
    if (from && !isNaN(new Date(from))) range.$gte = new Date(from);
    if (to && !isNaN(new Date(to))) range.$lt = new Date(to);
    if (Object.keys(range).length) q.dueDate = range;
  }
  if (and.length) q.$and = and;

  const tasks = await populateTask(Task.find(q).select("-alertLog").sort({ dueDate: 1, createdAt: -1 }).limit(Math.min(parseInt(limit) || 300, 500)));
  res.json({ success: true, count: tasks.length, data: tasks });
});

exports.getStats = asyncHandler(async (req, res) => {
  const q = visible(req);
  const now = new Date();
  const sod = new Date(now);
  sod.setHours(0, 0, 0, 0);
  const eod = new Date(now);
  eod.setHours(23, 59, 59, 999);
  const open = { ...q, status: { $ne: "done" } };
  const [total, openCount, overdue, dueToday, done, mine] = await Promise.all([
    Task.countDocuments(q),
    Task.countDocuments(open),
    Task.countDocuments({ ...open, dueDate: { $lt: now } }),
    Task.countDocuments({ ...open, dueDate: { $gte: sod, $lte: eod } }),
    Task.countDocuments({ ...q, status: "done" }),
    Task.countDocuments({ ...open, assignees: req.user._id }),
  ]);
  res.json({ success: true, data: { total, open: openCount, overdue, dueToday, done, mine } });
});

exports.getTask = asyncHandler(async (req, res) => {
  const task = await populateTask(Task.findOne({ _id: req.params.id, ...visible(req) }));
  if (!task) {
    res.status(404);
    throw new Error("Task not found");
  }
  res.json({ success: true, data: task });
});

exports.createTask = asyncHandler(async (req, res) => {
  const body = pickTaskBody(req.body);
  if (!body.title) {
    res.status(400);
    throw new Error("Task title is required");
  }
  checkAttachments(res, body.attachments);
  await checkRefs(req, res, body);
  if (body.status === "done") body.completedAt = new Date();
  const task = await Task.create({ ...body, createdBy: req.user._id, tenantId: req.user.tenantId || null });
  const populated = await populateTask(Task.findById(task._id));

  logActivity({ user: req.user, action: "CREATE", module: "Task", description: `Created task: ${task.title}`, targetId: task._id, ip: req.ip });
  if (task.assignees.length) {
    notifyAssigned(task, task.assignees, req.user);
    alerts.fireTaskEvent(task._id, "assigned", { actor: req.user });
  }
  res.status(201).json({ success: true, data: populated });
});

exports.updateTask = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, ...visible(req) });
  if (!task) {
    res.status(404);
    throw new Error("Task not found");
  }
  const body = pickTaskBody(req.body);
  if (body.title === "") {
    res.status(400);
    throw new Error("Task title is required");
  }
  checkAttachments(res, body.attachments);
  await checkRefs(req, res, body);

  const before = { status: task.status, assignees: ids(task.assignees), due: task.dueDate && +task.dueDate };
  // Keep the "already sent" memory of existing alerts, since the client never sees firedKeys.
  if (body.alerts) {
    const old = await Task.findById(task._id).select("+alerts.firedKeys");
    body.alerts = body.alerts.map((a) => {
      const prev = a._id && old.alerts.id(a._id);
      return { ...a, firedKeys: prev ? prev.firedKeys : [] };
    });
  }
  task.set(body);
  if (body.status && body.status !== before.status) task.completedAt = body.status === "done" ? new Date() : null;
  await task.save();

  logActivity({ user: req.user, action: "UPDATE", module: "Task", description: `Updated task: ${task.title}`, targetId: task._id, ip: req.ip });
  const added = ids(task.assignees).filter((i) => !before.assignees.includes(i));
  if (added.length) {
    notifyAssigned(task, added, req.user);
    alerts.fireTaskEvent(task._id, "assigned", { actor: req.user });
  }
  if (body.status && body.status !== before.status) fireStatus(task, before.status, req.user);
  res.json({ success: true, data: await populateTask(Task.findById(task._id)) });
});

function fireStatus(task, from, actor) {
  alerts.fireTaskEvent(task._id, "status_changed", { actor, from });
  if (task.status === "done") {
    alerts.fireTaskEvent(task._id, "completed", { actor });
    notify([task.createdBy].filter((id) => String(id) !== String(actor._id)), {
      tenantId: task.tenantId,
      type: "task_done",
      title: "Task completed",
      body: task.title,
      data: { screen: "Tasks", id: String(task._id) },
    });
  }
}
exports.setStatus = asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!Task.STATUSES.includes(status)) {
    res.status(400);
    throw new Error("Invalid status");
  }
  const task = await Task.findOne({ _id: req.params.id, ...visible(req) });
  if (!task) {
    res.status(404);
    throw new Error("Task not found");
  }
  const from = task.status;
  if (from !== status) {
    task.status = status;
    task.completedAt = status === "done" ? new Date() : null;
    await task.save();
    fireStatus(task, from, req.user);
  }
  res.json({ success: true, data: await populateTask(Task.findById(task._id)) });
});

exports.deleteTask = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, ...visible(req) });
  if (!task) {
    res.status(404);
    throw new Error("Task not found");
  }
  task.deletedAt = new Date();
  task.deletedBy = req.user._id;
  await task.save();
  logActivity({ user: req.user, action: "DELETE", module: "Task", description: `Deleted task: ${task.title}`, targetId: task._id, ip: req.ip });
  res.json({ success: true });
});

exports.addComment = asyncHandler(async (req, res) => {
  const text = String(req.body.text || "").trim().slice(0, 4000);
  if (!text) {
    res.status(400);
    throw new Error("Comment is empty");
  }
  const task = await Task.findOne({ _id: req.params.id, ...visible(req) });
  if (!task) {
    res.status(404);
    throw new Error("Task not found");
  }
  task.comments.push({ user: req.user._id, userName: req.user.name, text });
  await task.save();
  alerts.fireTaskEvent(task._id, "comment_added", { actor: req.user, comment: text });
  notify(task.assignees.filter((id) => String(id) !== String(req.user._id)), {
    tenantId: task.tenantId,
    type: "task_comment",
    title: `${req.user.name} commented`,
    body: `${task.title}: ${text.slice(0, 80)}`,
    data: { screen: "Tasks", id: String(task._id) },
  });
  res.status(201).json({ success: true, data: task.comments[task.comments.length - 1] });
});

exports.getAlertLog = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, ...visible(req) }).select("alertLog");
  if (!task) {
    res.status(404);
    throw new Error("Task not found");
  }
  res.json({ success: true, data: [...task.alertLog].reverse() });
});

exports.sendAlertNow = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, ...visible(req) }).select("_id");
  if (!task) {
    res.status(404);
    throw new Error("Task not found");
  }
  let sent;
  try {
    sent = await alerts.sendRuleNow(task._id, req.params.ruleId, { actor: req.user });
  } catch (e) {
    res.status(400);
    throw e;
  }
  res.json({ success: true, data: { sent }, message: sent ? `Sent ${sent} message(s)` : "Nothing was sent - check recipients and channel setup (see the alert history)" });
});

/* ---------- library + channel setup ---------- */

exports.getLibrary = asyncHandler(async (req, res) => {
  const templates = req.user.tenantId
    ? await WhatsappTemplate.find({ tenantId: req.user.tenantId, status: "APPROVED" }).select("displayName name variableCount bodyText language category").lean()
    : [];
  res.json({ success: true, data: { variables: VARIABLES, library: LIBRARY, waTemplates: templates } });
});

const PROVIDERS = {
  gmail: { host: "smtp.gmail.com", port: 587, secure: false },
  outlook: { host: "smtp-mail.outlook.com", port: 587, secure: false },
  zoho: { host: "smtp.zoho.in", port: 587, secure: false },
  yahoo: { host: "smtp.mail.yahoo.com", port: 465, secure: true },
  hostinger: { host: "smtp.hostinger.com", port: 465, secure: true },
};

// A custom SMTP host must resolve to a public address, otherwise "test connection" could probe our own network.
async function assertPublicHost(host) {
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error("Could not find that mail server");
  const priv = /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fc|fd|fe80)/i;
  if (addrs.some((a) => priv.test(a.address))) throw new Error("That mail server address is not allowed");
}

const emailView = (tenant) => {
  const c = tenant?.integrations?.taskEmail || {};
  return {
    enabled: !!c.enabled,
    configured: !!(c.user && c.pass),
    provider: c.provider || "gmail",
    host: c.host || "",
    port: c.port || 587,
    secure: !!c.secure,
    user: c.user || "",
    fromName: c.fromName || "",
    verifiedAt: c.verifiedAt || null,
    lastError: c.lastError || "",
  };
};
const myTenant = (req) => Tenant.findOne(req.user.tenantId ? { _id: req.user.tenantId } : { ownerUser: req.user._id });

exports.getEmailSettings = asyncHandler(async (req, res) => {
  res.json({ success: true, data: emailView(await myTenant(req)) });
});

exports.saveEmailSettings = asyncHandler(async (req, res) => {
  const tenant = await myTenant(req);
  if (!tenant) {
    res.status(404);
    throw new Error("Account not found");
  }
  const b = req.body;
  const provider = PROVIDERS[b.provider] ? b.provider : "custom";
  const preset = PROVIDERS[provider] || { host: String(b.host || "").trim(), port: Number(b.port) || 587, secure: !!b.secure };
  const user = String(b.user || "").trim();
  if (!/^\S+@\S+\.\S+$/.test(user)) {
    res.status(400);
    throw new Error("Enter the email address to send from");
  }
  const old = tenant.integrations?.taskEmail || {};
  // Blank password on an existing setup = keep the saved one (the browser never gets it back).
  const newPass = String(b.pass || "").replace(/\s/g, ""); // Google shows app passwords in 4-letter groups
  if (!newPass && !old.pass) {
    res.status(400);
    throw new Error("Enter the app password");
  }
  if (!preset.host) {
    res.status(400);
    throw new Error("Enter the SMTP server");
  }
  try {
    await assertPublicHost(preset.host);
  } catch (e) {
    res.status(400);
    throw e;
  }

  const next = {
    enabled: true,
    provider,
    host: preset.host,
    port: preset.port,
    secure: preset.secure,
    user,
    pass: newPass ? encrypt(newPass) : old.pass,
    fromName: String(b.fromName || "").trim().slice(0, 80),
    verifiedAt: null,
    lastError: "",
  };
  // Verify before saving as working: a wrong app password should say so now, not on the first alert.
  try {
    await alerts.createTransport(next).verify();
    next.verifiedAt = new Date();
  } catch (e) {
    next.lastError = e.message.slice(0, 200);
  }
  tenant.set("integrations.taskEmail", next);
  await tenant.save();
  if (!next.verifiedAt) {
    res.status(400);
    throw new Error(`Saved, but the mail server rejected the login: ${next.lastError}. For Gmail use an App Password (Google Account > Security > 2-Step Verification > App passwords).`);
  }
  res.json({ success: true, data: emailView(tenant), message: "Email connected" });
});

exports.testEmail = asyncHandler(async (req, res) => {
  const tenant = await myTenant(req);
  const to = String(req.body.to || req.user.email || "").trim();
  if (!/^\S+@\S+\.\S+$/.test(to)) {
    res.status(400);
    throw new Error("Enter a valid email to send the test to");
  }
  try {
    await alerts.sendMail(tenant, to, "Test email from Task Alerts", "This is a test message.\n\nIf you can read this, task email alerts are working.");
  } catch (e) {
    res.status(400);
    throw new Error(e.message);
  }
  res.json({ success: true, message: `Test email sent to ${to}` });
});

exports.disconnectEmail = asyncHandler(async (req, res) => {
  const tenant = await myTenant(req);
  if (tenant) {
    tenant.set("integrations.taskEmail", { enabled: false });
    await tenant.save();
  }
  res.json({ success: true });
});

exports.getWhatsappInfo = asyncHandler(async (req, res) => {
  const tenant = await myTenant(req);
  const wa = tenant?.integrations?.whatsapp;
  res.json({
    success: true,
    data: {
      connected: !!(wa?.isConnected && wa?.accessToken),
      numbers: (wa?.phoneNumbers || []).map((p) => ({ label: p.label || p.businessName, phoneNumber: p.phoneNumber })),
    },
  });
});

exports.testWhatsapp = asyncHandler(async (req, res) => {
  const tenant = await myTenant(req);
  const phone = String(req.body.phone || req.user.phone || "");
  const { sendTaskMessage } = require("./whatsappController");
  try {
    await sendTaskMessage(tenant?._id, phone, { text: "Test message from Task Alerts. WhatsApp alerts are working.", waTemplateId: req.body.waTemplateId || null, vars: [] });
  } catch (e) {
    res.status(400);
    throw new Error(e.message);
  }
  res.json({ success: true, message: "Test WhatsApp sent" });
});
