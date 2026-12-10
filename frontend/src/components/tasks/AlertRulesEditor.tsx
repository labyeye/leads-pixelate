import { useState } from "react";
import { Mail, Plus, Trash2, Send, Zap, Library, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WhatsAppNavIcon } from "@/components/icons/WhatsAppIcon";
import { tasksAPI, type TaskAlertRule, type TaskCondition, type TaskLibraryItem, type TaskRecipients } from "@/services/api";
import { useNotify } from "@/components/ui/Notification";
import { Area, Drop, Field, Label, Pick } from "./taskUi";
import { TemplatePicker, useTaskLibrary } from "./TemplatePicker";
import { CONDITION_FIELDS, OP_LABEL, PRIORITIES, STATUSES, TRIGGERS, emptyRule } from "./taskMeta";

const OFFSETS = [
  { value: "15", label: "15 minutes before" },
  { value: "30", label: "30 minutes before" },
  { value: "60", label: "1 hour before" },
  { value: "180", label: "3 hours before" },
  { value: "1440", label: "1 day before" },
  { value: "2880", label: "2 days before" },
  { value: "10080", label: "1 week before" },
];

function Recipients({ value, onChange, clientHint }: { value: TaskRecipients; onChange: (v: TaskRecipients) => void; clientHint: string }) {
  const box = (k: "assignees" | "creator" | "client", label: string) => (
    <label key={k} className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
      <input type="checkbox" checked={value[k]} onChange={(e) => onChange({ ...value, [k]: e.target.checked })} className="accent-[#024BAB] w-4 h-4" />
      {label}
    </label>
  );
  return (
    <div className="space-y-2">
      <Label>Send to</Label>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {box("assignees", "Assignees")}
        {box("creator", "Task creator")}
        {box("client", "Linked client / lead")}
      </div>
      <input
        value={value.custom.join(", ")}
        onChange={(e) => onChange({ ...value, custom: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })}
        placeholder={`Anyone else: ${clientHint}, comma separated`}
        className="border-2 w-full px-3 py-2 text-sm"
      />
    </div>
  );
}

function VarChips({ onInsert }: { onInsert: (k: string) => void }) {
  const lib = useTaskLibrary();
  return (
    <div className="flex flex-wrap gap-1">
      {(lib?.variables || []).map((v) => (
        <button key={v.key} type="button" onClick={() => onInsert(v.key)} title={`Insert {{${v.key}}}`} className="border border-black/40 px-1.5 py-0.5 text-[10px] bg-white hover:bg-[#FFDE00]/60 transition-colors">
          {v.label}
        </button>
      ))}
    </div>
  );
}

function Conditions({ value, onChange, users }: { value: TaskCondition[]; onChange: (v: TaskCondition[]) => void; users: { _id: string; name: string }[] }) {
  const set = (i: number, patch: Partial<TaskCondition>) => onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="space-y-2">
      <Label>Only if (all must match)</Label>
      {value.map((c, i) => {
        const def = CONDITION_FIELDS.find((f) => f.key === c.field) || CONDITION_FIELDS[0];
        const opts =
          def.kind === "priority" ? PRIORITIES.map((p) => ({ value: p.key, label: p.label }))
          : def.kind === "status" ? STATUSES.map((s) => ({ value: s.key, label: s.label }))
          : def.kind === "user" ? users.map((u) => ({ value: u._id, label: u.name }))
          : def.kind === "bool" ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }]
          : null;
        return (
          <div key={i} className="nb-rise flex flex-wrap items-end gap-2 border-2 border-black/20 p-2">
            <Pick className="w-36" value={c.field} onChange={(v) => { const d = CONDITION_FIELDS.find((f) => f.key === v)!; set(i, { field: v, op: d.ops[0], value: "" }); }} options={CONDITION_FIELDS.map((f) => ({ value: f.key, label: f.label }))} />
            <Pick className="w-28" value={c.op} onChange={(v) => set(i, { op: v })} options={def.ops.map((o) => ({ value: o, label: OP_LABEL[o] }))} />
            {opts ? (
              <Pick className="w-40" value={String(c.value ?? "")} onChange={(v) => set(i, { value: v })} options={opts} placeholder="Choose" />
            ) : (
              <Field className="w-40" type={def.kind === "number" ? "number" : "text"} value={c.value ?? ""} onChange={(e: any) => set(i, { value: e.target.value })} placeholder={def.kind === "number" ? "0-100" : "value"} />
            )}
            <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label="Remove condition" className="h-10 w-10 border-2 border-black bg-white hover:bg-red-500 hover:text-white flex items-center justify-center"><X className="w-4 h-4" /></button>
          </div>
        );
      })}
      <button type="button" onClick={() => onChange([...value, { field: "priority", op: "is", value: "high" }])} className="border-2 border-dashed border-black px-3 py-1.5 text-xs font-medium flex items-center gap-1 hover:bg-[#FFDE00]/30"><Plus className="w-3.5 h-3.5" /> Add condition</button>
    </div>
  );
}

function PickerDialog({ open, onClose, channel, selected, onPick }: { open: boolean; onClose: () => void; channel: "email" | "whatsapp"; selected?: string; onPick: (t: TaskLibraryItem) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl border-2 border-black rounded-lg p-0 gap-0 max-h-[90vh] overflow-y-auto">
        <DialogHeader className="border-b-2 border-black bg-[#024BAB] px-5 py-4 sticky top-0 z-10">
          <DialogTitle className="text-white font-medium uppercase tracking-wider text-base">{channel === "email" ? "Email" : "WhatsApp"} template library</DialogTitle>
        </DialogHeader>
        <div className="p-5 bg-white">
          <TemplatePicker channel={channel} selected={selected} onPick={(t) => { onPick(t); onClose(); }} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RuleCard({ rule, onChange, onRemove, users, taskId }: { rule: TaskAlertRule; onChange: (r: TaskAlertRule) => void; onRemove: () => void; users: { _id: string; name: string }[]; taskId?: string }) {
  const lib = useTaskLibrary();
  const notify = useNotify();
  const [pick, setPick] = useState<"email" | "whatsapp" | null>(null);
  const [sending, setSending] = useState(false);
  const set = (p: Partial<TaskAlertRule>) => onChange({ ...rule, ...p });
  const trig = TRIGGERS.find((t) => t.key === rule.trigger);
  const waT = lib?.waTemplates.find((t) => t._id === rule.whatsapp.waTemplateId);

  const fresh = !rule.email.body && !rule.whatsapp.text;
  const fill = (t: TaskLibraryItem, ch: "email" | "whatsapp") => {
    const base: Partial<TaskAlertRule> = fresh ? { trigger: t.trigger, name: rule.name || t.name } : { name: rule.name || t.name };
    if (ch === "email") onChange({ ...rule, ...base, email: { ...rule.email, enabled: true, templateKey: t.key, subject: t.subject, body: t.email } });
    else onChange({ ...rule, ...base, whatsapp: { ...rule.whatsapp, enabled: true, templateKey: t.key, text: t.whatsapp, vars: t.waVars } });
  };

  const sendNow = async () => {
    if (!taskId || !rule._id) return;
    setSending(true);
    try {
      const r = await tasksAPI.sendAlertNow(taskId, rule._id);
      (r.data.sent ? notify.success : notify.warning)("Alert", r.message);
    } catch (e: any) {
      notify.error("Could not send", e.message);
    } finally {
      setSending(false);
    }
  };

  const setWaTemplate = (id: string) => {
    const t = lib?.waTemplates.find((x) => x._id === id);
    const defaults = lib?.library.find((l) => l.key === rule.whatsapp.templateKey)?.waVars || [];
    const vars = t ? Array.from({ length: t.variableCount }, (_, i) => rule.whatsapp.vars[i] || defaults[i] || "recipient_name") : rule.whatsapp.vars;
    set({ whatsapp: { ...rule.whatsapp, waTemplateId: id === "none" ? null : id, vars } });
  };

  return (
    <div className="nb-rise border-2 border-black bg-[#fafafa] p-3 space-y-3 shadow-[3px_3px_0_#000]">
      <div className="flex items-center gap-2">
        <Zap className="w-4 h-4 text-[#f59e0b] shrink-0" />
        <input value={rule.name} onChange={(e) => set({ name: e.target.value })} placeholder="Alert name (e.g. Remind assignee before deadline)" className="flex-1 min-w-0 bg-transparent border-b-2 border-black/20 focus:border-black outline-none text-sm font-medium py-1" />
        <Switch checked={rule.enabled} onCheckedChange={(v) => set({ enabled: v })} aria-label="Alert enabled" />
        <button type="button" onClick={onRemove} aria-label="Delete alert" className="w-8 h-8 border-2 border-black bg-white hover:bg-red-500 hover:text-white flex items-center justify-center"><Trash2 className="w-4 h-4" /></button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Pick label="When" value={rule.trigger} onChange={(v) => set({ trigger: v })} options={TRIGGERS.map((t) => ({ value: t.key, label: t.label }))} />
        {rule.trigger === "due_soon" && <Pick label="How early" value={String(rule.offsetMinutes)} onChange={(v) => set({ offsetMinutes: Number(v) })} options={OFFSETS} />}
        {rule.trigger === "overdue" && <Pick label="Repeat" value={rule.repeat} onChange={(v) => set({ repeat: v as any })} options={[{ value: "once", label: "Once" }, { value: "daily", label: "Every day until done" }]} />}
        {(rule.trigger === "due_soon" || rule.trigger === "overdue") && <p className="text-xs text-black/50 sm:col-span-2 -mt-1">Needs a due date on the task.</p>}
        {trig && rule.trigger !== "due_soon" && rule.trigger !== "overdue" && <p className="text-xs text-black/50 self-end pb-2">{trig.hint}</p>}
      </div>

      <Conditions value={rule.conditions} onChange={(c) => set({ conditions: c })} users={users} />

      <Drop title="Email" icon={<Mail className="w-4 h-4" />} defaultOpen={rule.email.enabled} right={<Switch checked={rule.email.enabled} onCheckedChange={(v) => set({ email: { ...rule.email, enabled: v } })} aria-label="Send email" />}>
        <button type="button" onClick={() => setPick("email")} className="border-2 border-black bg-[#FFDE00] px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 hover:-translate-y-0.5 transition-transform"><Library className="w-3.5 h-3.5" /> Choose from template library</button>
        <Field label="Subject" value={rule.email.subject} onChange={(e: any) => set({ email: { ...rule.email, subject: e.target.value, templateKey: "" } })} maxLength={300} />
        <Area label="Message" rows={6} value={rule.email.body} onChange={(e: any) => set({ email: { ...rule.email, body: e.target.value, templateKey: "" } })} maxLength={8000} />
        <VarChips onInsert={(k) => set({ email: { ...rule.email, body: `${rule.email.body}{{${k}}}` } })} />
        <Recipients value={rule.email.to} onChange={(to) => set({ email: { ...rule.email, to } })} clientHint="name@company.com" />
      </Drop>

      <Drop title="WhatsApp" accent="#25D366" icon={<WhatsAppNavIcon className="w-4 h-4" />} defaultOpen={rule.whatsapp.enabled} right={<Switch checked={rule.whatsapp.enabled} onCheckedChange={(v) => set({ whatsapp: { ...rule.whatsapp, enabled: v } })} aria-label="Send WhatsApp" />}>
        <button type="button" onClick={() => setPick("whatsapp")} className="border-2 border-black bg-[#FFDE00] px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 hover:-translate-y-0.5 transition-transform"><Library className="w-3.5 h-3.5" /> Choose from template library</button>
        <Pick label="Send as" value={rule.whatsapp.waTemplateId || "none"} onChange={setWaTemplate} options={[{ value: "none", label: "Plain message (only works if they messaged you in the last 24h)" }, ...(lib?.waTemplates || []).map((t) => ({ value: t._id, label: `Approved template: ${t.displayName}` }))]} />
        {waT ? (
          <div className="space-y-2 border-2 border-black/20 p-2">
            <p className="text-xs text-black/60 whitespace-pre-line">{waT.bodyText}</p>
            {Array.from({ length: waT.variableCount }, (_, i) => (
              <Pick key={i} label={`Fills {{${i + 1}}}`} value={rule.whatsapp.vars[i] || "recipient_name"} onChange={(v) => { const vars = [...rule.whatsapp.vars]; vars[i] = v; set({ whatsapp: { ...rule.whatsapp, vars } }); }} options={(lib?.variables || []).map((v) => ({ value: v.key, label: v.label }))} />
            ))}
          </div>
        ) : (
          <>
            <Area label="Message" rows={5} value={rule.whatsapp.text} onChange={(e: any) => set({ whatsapp: { ...rule.whatsapp, text: e.target.value, templateKey: "" } })} maxLength={2000} />
            <VarChips onInsert={(k) => set({ whatsapp: { ...rule.whatsapp, text: `${rule.whatsapp.text}{{${k}}}` } })} />
          </>
        )}
        <Recipients value={rule.whatsapp.to} onChange={(to) => set({ whatsapp: { ...rule.whatsapp, to } })} clientHint="98xxxxxx10" />
      </Drop>

      {taskId && rule._id && (
        <button type="button" onClick={sendNow} disabled={sending} className="border-2 border-black bg-[#024BAB] text-white px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50">
          {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />} Send this alert now
        </button>
      )}

      <PickerDialog open={pick !== null} onClose={() => setPick(null)} channel={pick || "email"} selected={pick === "email" ? rule.email.templateKey : rule.whatsapp.templateKey} onPick={(t) => fill(t, pick || "email")} />
    </div>
  );
}

export function AlertRulesEditor({ value, onChange, users, taskId }: { value: TaskAlertRule[]; onChange: (v: TaskAlertRule[]) => void; users: { _id: string; name: string }[]; taskId?: string }) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-black/60">Alerts send an email and/or WhatsApp automatically. Set up the sender once under <b>Tasks &gt; Email</b> and <b>Tasks &gt; WhatsApp</b>.</p>
      {value.map((r, i) => (
        <RuleCard key={r._id || `new-${i}`} rule={r} users={users} taskId={taskId} onChange={(nr) => onChange(value.map((x, j) => (j === i ? nr : x)))} onRemove={() => onChange(value.filter((_, j) => j !== i))} />
      ))}
      {value.length < 10 && (
        <button type="button" onClick={() => onChange([...value, emptyRule()])} className={cn("w-full border-2 border-dashed border-black px-3 py-3 text-sm font-medium flex items-center justify-center gap-1.5 hover:bg-[#FFDE00]/30 transition-colors")}>
          <Plus className="w-4 h-4" /> Add alert
        </button>
      )}
    </div>
  );
}
