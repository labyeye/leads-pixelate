import { useEffect, useState } from "react";
import { Loader2, Plus, X, Trash2, Send, Check, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { tasksAPI, type TaskItem } from "@/services/api";
import { useNotify } from "@/components/ui/Notification";
import { Area, Chip, Field, Label, Pick } from "./taskUi";
import { ReferencesEditor } from "./ReferencesEditor";
import { AlertRulesEditor } from "./AlertRulesEditor";
import { PRIORITIES, STATUSES, fmtDue, fromLocalInput, toLocalInput } from "./taskMeta";

type User = { _id: string; name: string };
type Form = ReturnType<typeof blank>;

const blank = (t?: TaskItem | null, due = "") => ({
  title: t?.title || "",
  description: t?.description || "",
  status: t?.status || "todo",
  priority: t?.priority || "medium",
  assignees: (t?.assignees || []).map((a) => a._id),
  startDate: toLocalInput(t?.startDate),
  dueDate: toLocalInput(t?.dueDate) || due,
  tags: t?.tags || [],
  checklist: t?.checklist || [],
  attachments: t?.attachments || [],
  client: t?.client?._id || t?.client || "",
  alerts: t?.alerts || [],
});

function Assignees({ users, value, onChange }: { users: User[]; value: string[]; onChange: (v: string[]) => void }) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="space-y-1">
      <Label>Assign to</Label>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="w-full min-h-10 border-2 border-black rounded-lg nb-shadow-sm bg-white px-3 py-1.5 text-sm text-left flex items-center gap-2 flex-wrap">
            <Users className="w-4 h-4 shrink-0 text-black/50" />
            {value.length ? value.map((id) => <span key={id} className="bg-[#024BAB] text-white text-xs px-1.5 py-0.5">{users.find((u) => u._id === id)?.name || "User"}</span>) : <span className="text-black/50">Choose people</span>}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-64 p-0 border-2 border-black rounded-lg shadow-[4px_4px_0_#000] max-h-64 overflow-y-auto" align="start">
          {users.map((u) => (
            <button key={u._id} type="button" onClick={() => toggle(u._id)} className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-[#024BAB]/10 text-left">
              <span className={cn("w-4 h-4 border-2 border-black flex items-center justify-center", value.includes(u._id) && "bg-[#024BAB]")}>{value.includes(u._id) && <Check className="w-3 h-3 text-white" />}</span>
              {u.name}
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function TaskDialog({ open, task, defaultDue, users, clients, onClose, onSaved, onDelete }: { open: boolean; task: TaskItem | null; defaultDue?: string; users: User[]; clients: { _id: string; name: string; company?: string }[]; onClose: () => void; onSaved: (t: TaskItem) => void; onDelete?: (t: TaskItem) => void }) {
  const notify = useNotify();
  const [f, setF] = useState<Form>(blank(task, defaultDue));
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState("details");
  const [tag, setTag] = useState("");
  const [item, setItem] = useState("");
  const [comment, setComment] = useState("");
  const [log, setLog] = useState<any[]>([]);
  const [live, setLive] = useState<TaskItem | null>(task);

  useEffect(() => {
    if (!open) return;
    setF(blank(task, defaultDue));
    setLive(task);
    setTab("details");
    setLog([]);
    if (task) tasksAPI.getAlertLog(task._id).then((r) => setLog(r.data)).catch(() => {});
  }, [open, task]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return notify.error("Title is required");
    const needsDue = f.alerts.some((a) => a.enabled && (a.trigger === "due_soon" || a.trigger === "overdue"));
    if (needsDue && !f.dueDate) return notify.error("Add a due date", "A deadline alert needs a due date.");
    for (const a of f.alerts) {
      if (a.enabled && !a.email.enabled && !a.whatsapp.enabled) return notify.error("Alert has no channel", `Turn on Email or WhatsApp for "${a.name || "your alert"}", or switch it off.`);
    }
    try {
      setSaving(true);
      const payload = { ...f, startDate: fromLocalInput(f.startDate), dueDate: fromLocalInput(f.dueDate), client: f.client || null };
      const res = task ? await tasksAPI.update(task._id, payload) : await tasksAPI.create(payload);
      notify.success(task ? "Task updated" : "Task created", f.title);
      onSaved(res.data);
    } catch (err: any) {
      notify.error("Save failed", err.message);
    } finally {
      setSaving(false);
    }
  };

  const addComment = async () => {
    if (!task || !comment.trim()) return;
    try {
      const r = await tasksAPI.addComment(task._id, comment.trim());
      setLive((l) => (l ? { ...l, comments: [...l.comments, r.data] } : l));
      setComment("");
    } catch (err: any) {
      notify.error("Comment failed", err.message);
    }
  };

  const addTag = () => {
    const t = tag.trim().slice(0, 30);
    if (t && !f.tags.includes(t)) set({ tags: [...f.tags, t] });
    setTag("");
  };
  const addItem = () => {
    if (item.trim()) set({ checklist: [...f.checklist, { text: item.trim(), done: false }] });
    setItem("");
  };
  const done = f.checklist.filter((c) => c.done).length;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl border-2 border-black rounded-lg p-0 gap-0 max-h-[92vh] overflow-y-auto">
        <form onSubmit={submit}>
          <DialogHeader className="border-b-2 border-black bg-[#024BAB] px-5 py-4 sticky top-0 z-20">
            <DialogTitle className="text-white font-medium uppercase tracking-wider text-base">{task ? "Edit Task" : "New Task"}</DialogTitle>
          </DialogHeader>

          <Tabs value={tab} onValueChange={setTab} className="bg-white">
            <TabsList className="w-full justify-start rounded-none border-b-2 border-black bg-white h-auto p-0 sticky top-[57px] z-10 overflow-x-auto">
              {[["details", "Details"], ["refs", `References${f.attachments.length ? ` (${f.attachments.length})` : ""}`], ["alerts", `Alerts${f.alerts.length ? ` (${f.alerts.length})` : ""}`], ...(task ? [["activity", "Activity"]] : [])].map(([k, l]) => (
                <TabsTrigger key={k} value={k} className="rounded-none border-r-2 border-black px-4 py-2.5 text-xs font-medium uppercase tracking-wider data-[state=active]:bg-[#FFDE00] data-[state=active]:shadow-none">{l}</TabsTrigger>
              ))}
            </TabsList>

            <TabsContent value="details" className="p-5 space-y-4 mt-0 nb-rise">
              <Field label="Title *" value={f.title} onChange={(e: any) => set({ title: e.target.value })} maxLength={200} placeholder="What needs to be done?" autoFocus />
              <Area label="Description" rows={4} value={f.description} onChange={(e: any) => set({ description: e.target.value })} maxLength={10000} placeholder="Details, instructions, context..." />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Pick label="Status" value={f.status} onChange={(v) => set({ status: v as any })} options={STATUSES.map((s) => ({ value: s.key, label: s.label }))} />
                <Pick label="Priority" value={f.priority} onChange={(v) => set({ priority: v as any })} options={PRIORITIES.map((p) => ({ value: p.key, label: p.label }))} />
                <Field label="Start" type="datetime-local" value={f.startDate} onChange={(e: any) => set({ startDate: e.target.value })} />
                <Field label="Due" type="datetime-local" value={f.dueDate} onChange={(e: any) => set({ dueDate: e.target.value })} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Assignees users={users} value={f.assignees} onChange={(v) => set({ assignees: v })} />
                <Pick label="Client (optional)" value={f.client || "none"} onChange={(v) => set({ client: v === "none" ? "" : v })} options={[{ value: "none", label: "No client" }, ...clients.map((c) => ({ value: c._id, label: c.company ? `${c.name} - ${c.company}` : c.name }))]} />
              </div>

              <div className="space-y-1">
                <Label>Tags</Label>
                <div className="flex flex-wrap gap-1.5 border-2 p-2">
                  {f.tags.map((t) => (
                    <span key={t} className="nb-rise bg-[#FFDE00] border-2 border-black text-xs px-1.5 py-0.5 flex items-center gap-1">{t}<button type="button" onClick={() => set({ tags: f.tags.filter((x) => x !== t) })} aria-label={`Remove ${t}`}><X className="w-3 h-3" /></button></span>
                  ))}
                  <input value={tag} onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => (e.key === "Enter" || e.key === ",") && (e.preventDefault(), addTag())} onBlur={addTag} placeholder="Type and press Enter" className="flex-1 min-w-32 outline-none text-sm bg-transparent" />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label>Checklist</Label>
                  {f.checklist.length > 0 && <span className="text-[10px] font-medium tabular-nums">{done}/{f.checklist.length}</span>}
                </div>
                {f.checklist.length > 0 && <div className="h-2 border-2 border-black bg-white"><div className="h-full bg-[#16a34a] transition-all duration-500" style={{ width: `${(done / f.checklist.length) * 100}%` }} /></div>}
                {f.checklist.map((c, i) => (
                  <div key={i} className="nb-rise flex items-center gap-2 group">
                    <input type="checkbox" checked={c.done} onChange={(e) => set({ checklist: f.checklist.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)) })} className="accent-[#16a34a] w-4 h-4" />
                    <span className={cn("flex-1 text-sm transition-all", c.done && "line-through text-black/40")}>{c.text}</span>
                    <button type="button" onClick={() => set({ checklist: f.checklist.filter((_, j) => j !== i) })} aria-label="Remove item" className="opacity-0 group-hover:opacity-100 focus:opacity-100"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
                <div className="flex gap-2">
                  <input value={item} onChange={(e) => setItem(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addItem())} placeholder="Add a step" className="border-2 flex-1 px-3 py-1.5 text-sm" />
                  <button type="button" onClick={addItem} className="border-2 bg-white px-3 text-sm flex items-center gap-1"><Plus className="w-4 h-4" /> Add</button>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="refs" className="p-5 mt-0 nb-rise">
              <ReferencesEditor value={f.attachments} onChange={(v) => set({ attachments: v })} />
            </TabsContent>

            <TabsContent value="alerts" className="p-5 mt-0 nb-rise">
              <AlertRulesEditor value={f.alerts} onChange={(v) => set({ alerts: v })} users={users} taskId={task?._id} />
            </TabsContent>

            {task && (
              <TabsContent value="activity" className="p-5 mt-0 space-y-5 nb-rise">
                <div className="space-y-2">
                  <Label>Comments</Label>
                  {(live?.comments || []).map((c) => (
                    <div key={c._id} className="nb-rise border-2 border-black/20 p-2 text-sm"><span className="font-medium">{c.userName}</span> <span className="text-[10px] text-black/40">{fmtDue(c.createdAt)}</span><p className="whitespace-pre-line">{c.text}</p></div>
                  ))}
                  {!live?.comments?.length && <p className="text-xs text-black/40">No comments yet.</p>}
                  <div className="flex gap-2">
                    <input value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addComment())} placeholder="Write a comment" className="border-2 flex-1 px-3 py-2 text-sm" />
                    <button type="button" onClick={addComment} className="border-2 bg-[#024BAB] text-white px-3 text-sm flex items-center gap-1"><Send className="w-4 h-4" /> Post</button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Alert history</Label>
                  {log.length === 0 && <p className="text-xs text-black/40">Nothing sent yet.</p>}
                  {log.map((l, i) => (
                    <div key={i} className="flex items-center gap-2 text-xs border-b border-black/10 pb-1">
                      <Chip color={l.ok ? "#16a34a" : "#dc2626"}>{l.ok ? "Sent" : "Failed"}</Chip>
                      <span className="font-medium capitalize">{l.channel}</span>
                      <span className="truncate flex-1">{l.to}{!l.ok && l.error ? ` - ${l.error}` : ""}</span>
                      <span className="text-black/40 shrink-0">{fmtDue(l.at)}</span>
                    </div>
                  ))}
                </div>
              </TabsContent>
            )}
          </Tabs>

          <DialogFooter className="border-t-2 border-black px-5 py-3 flex gap-2 bg-white sticky bottom-0 z-20 sm:justify-between">
            <div>{task && onDelete && <button type="button" onClick={() => onDelete(task)} className="border-2 border-black bg-white text-red-600 px-3 py-2 text-sm font-medium flex items-center gap-1.5 hover:bg-red-500 hover:text-white"><Trash2 className="w-4 h-4" /> Delete</button>}</div>
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="border-2 bg-white text-black px-4 py-2 text-sm font-medium">Cancel</button>
              <button type="submit" disabled={saving} className="border-2 bg-[#024BAB] text-white px-5 py-2 text-sm font-medium flex items-center gap-2 disabled:opacity-50">
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}{task ? "Update Task" : "Create Task"}
              </button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
