const mongoose = require("mongoose");
const softDelete = require("./plugins/softDelete");

const STATUSES = ["todo", "in_progress", "review", "done"];
const PRIORITIES = ["low", "medium", "high", "urgent"];
const TRIGGERS = ["assigned", "status_changed", "due_soon", "overdue", "completed", "comment_added", "manual"];
const COND_FIELDS = ["priority", "status", "assignee", "tag", "has_client", "has_attachments", "checklist_done"];
const COND_OPS = ["is", "is_not", "in", "contains", "gte", "lte"];

// A reference attached to the task: an uploaded file/photo/video, a plain link, or a note.
const attachmentSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ["file", "image", "video", "audio", "link", "note"], default: "file" },
    name: { type: String, trim: true, maxlength: 200, default: "" },
    url: { type: String, trim: true, maxlength: 1000, default: "" },
    note: { type: String, maxlength: 4000, default: "" },
    size: { type: Number, default: 0 },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const conditionSchema = new mongoose.Schema(
  {
    field: { type: String, enum: COND_FIELDS, required: true },
    op: { type: String, enum: COND_OPS, default: "is" },
    value: { type: mongoose.Schema.Types.Mixed, default: "" },
  },
  { _id: false },
);

const recipientSchema = new mongoose.Schema(
  {
    assignees: { type: Boolean, default: true },
    creator: { type: Boolean, default: false },
    client: { type: Boolean, default: false }, // the linked client / lead's own email or phone
    custom: { type: [String], default: [] }, // extra emails or phone numbers
  },
  { _id: false },
);

// "When X happens, if all conditions hold, send these messages."
const alertRuleSchema = new mongoose.Schema({
  name: { type: String, trim: true, maxlength: 80, default: "" },
  enabled: { type: Boolean, default: true },
  trigger: { type: String, enum: TRIGGERS, default: "assigned" },
  offsetMinutes: { type: Number, min: 0, max: 60 * 24 * 30, default: 60 }, // due_soon: how long before the deadline
  repeat: { type: String, enum: ["once", "daily"], default: "once" }, // overdue only
  conditions: { type: [conditionSchema], default: [] },
  email: {
    enabled: { type: Boolean, default: false },
    templateKey: { type: String, default: "" },
    subject: { type: String, maxlength: 300, default: "" },
    body: { type: String, maxlength: 8000, default: "" },
    to: { type: recipientSchema, default: () => ({}) },
  },
  whatsapp: {
    enabled: { type: Boolean, default: false },
    templateKey: { type: String, default: "" },
    text: { type: String, maxlength: 2000, default: "" }, // plain text, delivered inside the 24h window
    waTemplateId: { type: mongoose.Schema.Types.ObjectId, ref: "WhatsappTemplate", default: null }, // approved Meta template
    vars: { type: [String], default: [] }, // variable key for {{1}}, {{2}}...
    to: { type: recipientSchema, default: () => ({}) },
  },
  // Keys of time-based alerts already sent, so a rule fires once per deadline even if cron runs overlap.
  firedKeys: { type: [String], default: [], select: false },
});

const taskSchema = new mongoose.Schema(
  {
    title: { type: String, required: [true, "Task title is required"], trim: true, maxlength: 200 },
    description: { type: String, maxlength: 10000, default: "" },
    status: { type: String, enum: STATUSES, default: "todo" },
    priority: { type: String, enum: PRIORITIES, default: "medium" },
    assignees: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    startDate: { type: Date, default: null },
    dueDate: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    tags: { type: [String], default: [] },
    checklist: [{ text: { type: String, trim: true, maxlength: 300 }, done: { type: Boolean, default: false } }],
    attachments: { type: [attachmentSchema], default: [] },
    client: { type: mongoose.Schema.Types.ObjectId, ref: "Client", default: null },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: "Lead", default: null },
    alerts: { type: [alertRuleSchema], default: [] },
    comments: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        userName: { type: String, default: "" },
        text: { type: String, maxlength: 4000 },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    // What the alert engine sent (newest last, capped) so a failed email/WhatsApp is visible.
    alertLog: [
      {
        at: { type: Date, default: Date.now },
        trigger: String,
        channel: { type: String, enum: ["email", "whatsapp"] },
        to: String,
        ok: Boolean,
        error: { type: String, default: "" },
      },
    ],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", default: null },
  },
  { timestamps: true },
);

taskSchema.index({ tenantId: 1, status: 1 });
taskSchema.index({ tenantId: 1, dueDate: 1 });
taskSchema.index({ assignees: 1 });
taskSchema.index({ title: "text", description: "text", tags: "text" });

taskSchema.plugin(softDelete);

const Task = mongoose.model("Task", taskSchema);
Task.STATUSES = STATUSES;
Task.PRIORITIES = PRIORITIES;
Task.TRIGGERS = TRIGGERS;
module.exports = Task;
