// Task alerts: "when <trigger> happens and the conditions hold, send these email / WhatsApp messages".
// Event triggers (assigned, status_changed, completed, comment_added, manual) are fired from taskController;
// time triggers (due_soon, overdue) are swept by runTaskAlerts() on a cron. Nothing here ever throws into a caller.
const nodemailer = require("nodemailer");
const Task = require("../models/Task");
const Tenant = require("../models/Tenant");
const { decrypt } = require("../utils/encryption");
const { LIBRARY } = require("../utils/taskTemplates");
const log = require("../utils/logger").scope("TaskAlerts");

const STATUS_LABEL = { todo: "To Do", in_progress: "In Progress", review: "In Review", done: "Done" };
const PRIORITY_LABEL = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };

/* ---------- pure helpers (covered by scripts/taskAlert.test.js) ---------- */

const fillVars = (tpl, vars) => String(tpl || "").replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (vars[k] == null || vars[k] === "" ? "-" : String(vars[k])));

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Plain-text body -> safe HTML: everything is escaped first, then only http(s) URLs become links.
const toHtml = (text, company) => {
  const body = escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#024BAB">$1</a>')
    .replace(/\n/g, "<br>");
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;line-height:1.55;max-width:560px;margin:auto;border:2px solid #111;padding:20px">${body}</div>${
    company ? `<p style="font-family:Arial,sans-serif;font-size:11px;color:#888;text-align:center">Sent by ${escapeHtml(company)} via task alerts</p>` : ""
  }`;
};

const asList = (v) => (Array.isArray(v) ? v : String(v ?? "").split(",")).map((x) => String(x).trim()).filter(Boolean);
const ids = (arr) => (arr || []).map((a) => String(a?._id || a));

function conditionHolds(c, task) {
  const v = c.value;
  switch (c.field) {
    case "priority":
    case "status": {
      const cur = String(task[c.field]);
      if (c.op === "is_not") return cur !== String(v);
      if (c.op === "in") return asList(v).includes(cur);
      return cur === String(v);
    }
    case "assignee": {
      const has = ids(task.assignees);
      if (c.op === "is_not") return !asList(v).some((x) => has.includes(x));
      return asList(v).some((x) => has.includes(x));
    }
    case "tag": {
      const tags = (task.tags || []).map((t) => t.toLowerCase());
      const want = asList(v).map((t) => t.toLowerCase());
      return c.op === "is_not" ? !want.some((t) => tags.includes(t)) : want.some((t) => tags.includes(t));
    }
    case "has_client": {
      const has = !!(task.client || task.lead);
      return String(v) === "false" ? !has : has;
    }
    case "has_attachments": {
      const has = (task.attachments || []).length > 0;
      return String(v) === "false" ? !has : has;
    }
    case "checklist_done": {
      const list = task.checklist || [];
      const pct = list.length ? (list.filter((i) => i.done).length / list.length) * 100 : 0;
      return c.op === "lte" ? pct <= Number(v) : pct >= Number(v);
    }
    default:
      return true;
  }
}
const matchesConditions = (conds, task) => (conds || []).every((c) => conditionHolds(c, task));

const fmtDate = (d) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "No due date");

/* ---------- delivery ---------- */

const taskLink = (task) => `${process.env.CLIENT_URL || "http://localhost:5173"}/tasks?open=${task._id}`;

function varsFor(task, tenant, recipient, ctx = {}) {
  return {
    recipient_name: recipient?.name || "there",
    task_title: task.title,
    task_description: (task.description || "").slice(0, 600),
    due_date: fmtDate(task.dueDate),
    priority: PRIORITY_LABEL[task.priority] || task.priority,
    status: STATUS_LABEL[task.status] || task.status,
    assignee_names: (task.assignees || []).map((a) => a.name).filter(Boolean).join(", ") || "Unassigned",
    created_by: task.createdBy?.name || "",
    client_name: task.client?.name || task.lead?.name || "",
    company: tenant?.companyName || tenant?.name || "",
    task_link: taskLink(task),
    comment: ctx.comment || "",
  };
}

// Who a message goes to: ticked groups plus any custom emails/numbers, de-duplicated.
function resolveRecipients(task, to = {}) {
  const emails = new Map();
  const phones = new Map();
  const addPerson = (p) => {
    if (!p) return;
    if (p.email) emails.set(String(p.email).toLowerCase(), { name: p.name, email: p.email });
    if (p.phone) phones.set(String(p.phone).replace(/\D/g, "").slice(-10), { name: p.name, phone: p.phone });
  };
  if (to.assignees) (task.assignees || []).forEach(addPerson);
  if (to.creator) addPerson(task.createdBy);
  if (to.client) {
    addPerson(task.client);
    addPerson(task.lead);
  }
  for (const c of to.custom || []) {
    if (/^\S+@\S+\.\S+$/.test(c)) emails.set(c.toLowerCase(), { name: "", email: c });
    else if (c.replace(/\D/g, "").length >= 10) phones.set(c.replace(/\D/g, "").slice(-10), { name: "", phone: c });
  }
  return { emails: [...emails.values()], phones: [...phones.values()] };
}

function createTransport(cfg) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: !!cfg.secure,
    auth: { user: cfg.user, pass: decrypt(cfg.pass) },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

async function sendMail(tenant, to, subject, text) {
  const cfg = tenant?.integrations?.taskEmail;
  if (!cfg?.enabled || !cfg.user || !cfg.pass) throw new Error("Email is not set up (Tasks > Email Setup)");
  const company = tenant.companyName || tenant.name || "";
  await createTransport(cfg).sendMail({
    from: cfg.fromName ? `"${cfg.fromName.replace(/"/g, "")}" <${cfg.user}>` : cfg.user,
    to,
    subject,
    text,
    html: toHtml(text, company),
  });
}

const waVarList = (rule, vars) => (rule.whatsapp.vars || []).map((k) => vars[k] || "-");

async function logResult(taskId, trigger, channel, to, error) {
  await Task.updateOne(
    { _id: taskId },
    { $push: { alertLog: { $each: [{ at: new Date(), trigger, channel, to, ok: !error, error: error ? String(error).slice(0, 300) : "" }], $slice: -50 } } },
  ).catch(() => {});
}

// Sends one rule's email and/or WhatsApp for a fully loaded task. Returns how many messages went out.
async function deliverRule(task, rule, ctx = {}) {
  const tenant = task.tenantId ? await Tenant.findById(task.tenantId) : null;
  const { sendTaskMessage } = require("../controllers/whatsappController");
  let sent = 0;

  if (rule.email?.enabled) {
    const { emails } = resolveRecipients(task, rule.email.to);
    for (const r of emails) {
      const vars = varsFor(task, tenant, r, ctx);
      try {
        await sendMail(tenant, r.email, fillVars(rule.email.subject, vars), fillVars(rule.email.body, vars));
        sent++;
        await logResult(task._id, ctx.trigger || rule.trigger, "email", r.email, null);
      } catch (e) {
        await logResult(task._id, ctx.trigger || rule.trigger, "email", r.email, e.message);
      }
    }
  }

  if (rule.whatsapp?.enabled) {
    const { phones } = resolveRecipients(task, rule.whatsapp.to);
    for (const r of phones) {
      const vars = varsFor(task, tenant, r, ctx);
      try {
        await sendTaskMessage(task.tenantId, r.phone, {
          text: fillVars(rule.whatsapp.text, vars),
          waTemplateId: rule.whatsapp.waTemplateId || null,
          vars: waVarList(rule, vars),
        });
        sent++;
        await logResult(task._id, ctx.trigger || rule.trigger, "whatsapp", r.phone, null);
      } catch (e) {
        await logResult(task._id, ctx.trigger || rule.trigger, "whatsapp", r.phone, e.message);
      }
    }
  }
  return sent;
}

const loadFull = (id) =>
  Task.findById(id)
    .populate("assignees", "name email phone")
    .populate("createdBy", "name email phone")
    .populate("client", "name email phone")
    .populate("lead", "name email phone");

/** Fire every enabled rule on this task for an event. Fire-and-forget. */
function fireTaskEvent(taskId, trigger, ctx = {}) {
  (async () => {
    const task = await loadFull(taskId);
    if (!task) return;
    for (const rule of task.alerts) {
      if (!rule.enabled || rule.trigger !== trigger) continue;
      if (!matchesConditions(rule.conditions, task)) continue;
      await deliverRule(task, rule, { ...ctx, trigger });
    }
  })().catch((e) => log.error("fireTaskEvent failed", { trigger, message: e.message }));
}

/** "Send now" from the task screen: runs one rule ignoring its trigger and conditions. Returns the count sent. */
async function sendRuleNow(taskId, ruleId, ctx = {}) {
  const task = await loadFull(taskId);
  const rule = task?.alerts.id(ruleId);
  if (!rule) throw new Error("Alert not found");
  return deliverRule(task, rule, { ...ctx, trigger: "manual" });
}

/* ---------- time-based sweep ---------- */

const istDay = (d) => new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

// Which time-based key (if any) is due for this rule right now.
function dueKey(rule, dueDate, now) {
  const due = new Date(dueDate);
  if (rule.trigger === "due_soon") {
    const start = new Date(due.getTime() - (rule.offsetMinutes || 0) * 60000);
    return now >= start && now < due ? `due_soon:${due.toISOString()}` : null;
  }
  if (rule.trigger === "overdue" && now >= due) {
    return rule.repeat === "daily" ? `overdue:${due.toISOString()}:${istDay(now)}` : `overdue:${due.toISOString()}`;
  }
  return null;
}

async function runTaskAlerts() {
  try {
    const now = new Date();
    const tasks = await Task.find({
      status: { $ne: "done" },
      dueDate: { $ne: null },
      alerts: { $elemMatch: { enabled: true, trigger: { $in: ["due_soon", "overdue"] } } },
    })
      .select("_id dueDate alerts")
      .limit(1000)
      .lean();

    for (const t of tasks) {
      for (const rule of t.alerts) {
        if (!rule.enabled) continue;
        const key = dueKey(rule, t.dueDate, now);
        if (!key) continue;
        // Claim the key atomically: only the run that records it sends, so overlapping runs can't double-send.
        const claim = await Task.updateOne(
          { _id: t._id, alerts: { $elemMatch: { _id: rule._id, firedKeys: { $ne: key } } } },
          { $push: { "alerts.$.firedKeys": key } },
        );
        if (!claim.modifiedCount) continue;
        const full = await loadFull(t._id);
        const live = full?.alerts.id(rule._id);
        if (live && matchesConditions(live.conditions, full)) await deliverRule(full, live, { trigger: rule.trigger });
      }
    }
  } catch (e) {
    log.error("Task alert sweep failed", { message: e.message });
  }
}

module.exports = {
  fireTaskEvent,
  sendRuleNow,
  runTaskAlerts,
  sendMail,
  createTransport,
  LIBRARY,
  // exported for the test
  fillVars,
  toHtml,
  matchesConditions,
  dueKey,
  resolveRecipients,
};
