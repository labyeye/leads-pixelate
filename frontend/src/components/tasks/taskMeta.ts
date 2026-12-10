import type { TaskAlertRule, TaskAttachment, TaskItem, TaskStatus } from "@/services/api";

export const STATUSES: { key: TaskStatus; label: string; color: string }[] = [
  { key: "todo", label: "To Do", color: "#64748b" },
  { key: "in_progress", label: "In Progress", color: "#024BAB" },
  { key: "review", label: "In Review", color: "#f59e0b" },
  { key: "done", label: "Done", color: "#16a34a" },
];

export const PRIORITIES = [
  { key: "low", label: "Low", color: "#64748b" },
  { key: "medium", label: "Medium", color: "#024BAB" },
  { key: "high", label: "High", color: "#f59e0b" },
  { key: "urgent", label: "Urgent", color: "#dc2626" },
] as const;

export const statusOf = (k: string) => STATUSES.find((s) => s.key === k) || STATUSES[0];
export const priorityOf = (k: string) => PRIORITIES.find((p) => p.key === k) || PRIORITIES[1];

export const TRIGGERS = [
  { key: "assigned", label: "Task is assigned", hint: "When someone is added as an assignee" },
  { key: "status_changed", label: "Status changes", hint: "Use a condition to limit to one status" },
  { key: "completed", label: "Task is completed", hint: "When it moves to Done" },
  { key: "due_soon", label: "Deadline is near", hint: "A set time before the due date" },
  { key: "overdue", label: "Task is overdue", hint: "After the due date passes and it is not done" },
  { key: "comment_added", label: "New comment", hint: "When someone comments" },
  { key: "manual", label: "Only when I press Send", hint: "Never automatic" },
];

export const CONDITION_FIELDS = [
  { key: "priority", label: "Priority", ops: ["is", "is_not", "in"], kind: "priority" },
  { key: "status", label: "Status", ops: ["is", "is_not", "in"], kind: "status" },
  { key: "assignee", label: "Assignee", ops: ["is", "is_not"], kind: "user" },
  { key: "tag", label: "Tag", ops: ["is", "is_not"], kind: "text" },
  { key: "has_client", label: "Has client / lead", ops: ["is"], kind: "bool" },
  { key: "has_attachments", label: "Has references", ops: ["is"], kind: "bool" },
  { key: "checklist_done", label: "Checklist done %", ops: ["gte", "lte"], kind: "number" },
] as const;

export const OP_LABEL: Record<string, string> = {
  is: "is",
  is_not: "is not",
  in: "is any of",
  gte: "at least",
  lte: "at most",
};

export const EMAIL_PROVIDERS = [
  { key: "gmail", label: "Gmail / Google Workspace", host: "smtp.gmail.com", port: 587, help: "Google Account > Security > 2-Step Verification > App passwords" },
  { key: "outlook", label: "Outlook / Microsoft 365", host: "smtp-mail.outlook.com", port: 587, help: "Microsoft account > Security > App passwords" },
  { key: "zoho", label: "Zoho Mail", host: "smtp.zoho.in", port: 587, help: "Zoho Accounts > Security > App Passwords" },
  { key: "yahoo", label: "Yahoo Mail", host: "smtp.mail.yahoo.com", port: 465, help: "Yahoo Account Security > Generate app password" },
  { key: "hostinger", label: "Hostinger / cPanel mail", host: "smtp.hostinger.com", port: 465, help: "Use the mailbox password" },
  { key: "custom", label: "Other (custom SMTP)", host: "", port: 587, help: "Ask your mail host for the SMTP server and port" },
];

export const emptyRecipients = (assignees = true) => ({ assignees, creator: false, client: false, custom: [] as string[] });

export const emptyRule = (over: Partial<TaskAlertRule> = {}): TaskAlertRule => ({
  name: "",
  enabled: true,
  trigger: "assigned",
  offsetMinutes: 60,
  repeat: "once",
  conditions: [],
  email: { enabled: false, templateKey: "", subject: "", body: "", to: emptyRecipients() },
  whatsapp: { enabled: false, templateKey: "", text: "", waTemplateId: null, vars: [], to: emptyRecipients() },
  ...over,
});

export const kindFromFile = (f: File): TaskAttachment["kind"] =>
  f.type.startsWith("image/") ? "image" : f.type.startsWith("video/") ? "video" : f.type.startsWith("audio/") ? "audio" : "file";

export const fmtSize = (n?: number) => (!n ? "" : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export const isOverdue = (t: Pick<TaskItem, "dueDate" | "status">) => !!t.dueDate && t.status !== "done" && new Date(t.dueDate) < new Date();

export const fmtDue = (d?: string | null) =>
  d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "No due date";

// <input type="datetime-local"> wants local "YYYY-MM-DDTHH:mm"
export const toLocalInput = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
