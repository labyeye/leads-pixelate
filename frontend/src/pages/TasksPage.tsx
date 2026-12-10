import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, BarChart3, CalendarClock, CalendarDays, CheckCircle2, ClipboardList, KanbanSquare, List, Loader2, Paperclip, Plus, Search, User, Zap } from "lucide-react";
import { AppLayout } from "@/components/layout/AppLayout";
import { StatCard } from "@/components/ui/StatCard";
import { useNotify } from "@/components/ui/Notification";
import { usePermission } from "@/hooks/usePermission";
import { cn } from "@/lib/utils";
import { clientsAPI, tasksAPI, usersAPI, type TaskItem, type TaskStatus } from "@/services/api";
import { TaskDialog } from "@/components/tasks/TaskDialog";
import { Chip } from "@/components/tasks/taskUi";
import { TasksCalendar } from "@/components/tasks/TasksCalendar";
import { TasksInsights } from "@/components/tasks/TasksInsights";
import { STATUSES, fmtDue, isOverdue, priorityOf, statusOf, toLocalInput } from "@/components/tasks/taskMeta";

type View = "board" | "list" | "calendar" | "insights";
const VIEWS = [
  ["board", "Board", KanbanSquare],
  ["list", "List", List],
  ["calendar", "Calendar", CalendarDays],
  ["insights", "Insights", BarChart3],
] as const;
type Stats = { total: number; open: number; overdue: number; dueToday: number; done: number; mine: number };
const FILTERS = [
  { key: "", label: "All" },
  { key: "mine", label: "Mine" },
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Due today" },
  { key: "week", label: "This week" },
];

const initials = (n: string) => n.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

function People({ list }: { list: TaskItem["assignees"] }) {
  if (!list.length) return <span className="text-xs text-black/40">Unassigned</span>;
  return (
    <div className="flex -space-x-1.5">
      {list.slice(0, 3).map((a) => (
        <span key={a._id} title={a.name} className="w-6 h-6 rounded-full border-2 border-black bg-[#FFDE00] text-[9px] font-medium flex items-center justify-center">{initials(a.name)}</span>
      ))}
      {list.length > 3 && <span className="w-6 h-6 rounded-full border-2 border-black bg-white text-[9px] font-medium flex items-center justify-center">+{list.length - 3}</span>}
    </div>
  );
}

function Meta({ t }: { t: TaskItem }) {
  const p = priorityOf(t.priority);
  const doneItems = t.checklist.filter((c) => c.done).length;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Chip color={p.color}>{p.label}</Chip>
      {t.dueDate && <span className={cn("text-[11px] font-medium flex items-center gap-1", isOverdue(t) ? "text-red-600" : "text-black/60")}><CalendarClock className="w-3 h-3" />{fmtDue(t.dueDate)}</span>}
      {t.attachments.length > 0 && <span className="text-[11px] text-black/50 flex items-center gap-0.5"><Paperclip className="w-3 h-3" />{t.attachments.length}</span>}
      {t.alerts.some((a) => a.enabled) && <span title="Alerts on" className="text-[11px] text-[#f59e0b] flex items-center gap-0.5"><Zap className="w-3 h-3" /></span>}
      {t.checklist.length > 0 && <span className="text-[11px] text-black/50 tabular-nums">{doneItems}/{t.checklist.length}</span>}
    </div>
  );
}

export default function TasksPage() {
  const notify = useNotify();
  const { can } = usePermission();
  const [params, setParams] = useSearchParams();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>(() => (VIEWS.some((v) => v[0] === localStorage.getItem("tasks-view")) ? (localStorage.getItem("tasks-view") as View) : "board"));
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [editing, setEditing] = useState<TaskItem | null>(null);
  const [dialog, setDialog] = useState(false);
  const [defaultDue, setDefaultDue] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const q: Record<string, string> = { limit: "500" };
      if (filter === "mine") q.assignee = "me";
      else if (filter) q.due = filter;
      if (search.trim()) q.search = search.trim();
      const [t, s] = await Promise.all([tasksAPI.getAll(q), tasksAPI.getStats()]);
      setTasks(t.data);
      setStats(s.data);
    } catch (e: any) {
      notify.error("Could not load tasks", e.message);
    } finally {
      setLoading(false);
    }
  }, [filter, search]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const id = setTimeout(load, search ? 250 : 0);
    return () => clearTimeout(id);
  }, [load, search]);

  useEffect(() => {
    usersAPI.getAll().then((r) => setUsers(r.data.filter((u: any) => u.status !== "inactive"))).catch(() => {});
    clientsAPI.getAll({ limit: "500" }).then((r) => setClients(r.data)).catch(() => {});
  }, []);

  // /tasks?open=<id> (links inside alert emails and WhatsApp messages)
  useEffect(() => {
    if (params.get("new") === "1") {
      open(null);
      setParams({}, { replace: true });
      return;
    }
    const id = params.get("open");
    if (!id) return;
    tasksAPI.getById(id).then((r) => { setEditing(r.data); setDialog(true); }).catch(() => notify.error("Task not found")).finally(() => setParams({}, { replace: true }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const move = async (id: string, status: TaskStatus) => {
    const prev = tasks;
    setTasks((ts) => ts.map((t) => (t._id === id ? { ...t, status } : t)));
    try {
      await tasksAPI.setStatus(id, status);
      tasksAPI.getStats().then((s) => setStats(s.data));
    } catch (e: any) {
      setTasks(prev);
      notify.error("Could not move task", e.message);
    }
  };

  const remove = async (t: TaskItem) => {
    if (!window.confirm(`Delete "${t.title}"?`)) return;
    try {
      await tasksAPI.delete(t._id);
      notify.success("Task deleted");
      setDialog(false);
      load();
    } catch (e: any) {
      notify.error("Delete failed", e.message);
    }
  };

  const open = (t: TaskItem | null, due = "") => { setEditing(t); setDefaultDue(due); setDialog(true); };
  const reschedule = async (t: TaskItem, day: Date) => {
    const old = new Date(t.dueDate!);
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate(), old.getHours(), old.getMinutes());
    const prev = tasks;
    setTasks((ts) => ts.map((x) => (x._id === t._id ? { ...x, dueDate: next.toISOString() } : x)));
    try {
      await tasksAPI.update(t._id, { dueDate: next.toISOString() });
      notify.success("Rescheduled", `${t.title} is now due ${fmtDue(next.toISOString())}`);
    } catch (e: any) {
      setTasks(prev);
      notify.error("Could not reschedule", e.message);
    }
  };
  const byStatus = useMemo(() => Object.fromEntries(STATUSES.map((s) => [s.key, tasks.filter((t) => t.status === s.key)])), [tasks]);
  const canEdit = can("Tasks", "update");

  const Card = ({ t }: { t: TaskItem }) => (
    <div
      draggable={canEdit}
      onDragStart={() => setDragId(t._id)}
      onDragEnd={() => { setDragId(null); setOverCol(null); }}
      onClick={() => open(t)}
      className={cn("nb-rise border-2 border-black bg-white p-3 cursor-pointer space-y-2 transition-all hover:-translate-y-0.5 hover:shadow-[3px_3px_0_#000]", dragId === t._id && "opacity-40 rotate-1")}
    >
      <p className={cn("text-sm font-medium leading-snug", t.status === "done" && "line-through text-black/40")}>{t.title}</p>
      {t.tags.length > 0 && <div className="flex flex-wrap gap-1">{t.tags.slice(0, 3).map((g) => <span key={g} className="text-[10px] bg-[#FFDE00]/70 border border-black/30 px-1">{g}</span>)}</div>}
      <Meta t={t} />
      <People list={t.assignees} />
    </div>
  );

  return (
    <AppLayout title="Tasks">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <StatCard label="Open" value={stats?.open ?? 0} icon={ClipboardList} onClick={() => setFilter("")} />
        <StatCard label="Due today" value={stats?.dueToday ?? 0} icon={CalendarClock} color="#f59e0b" active={filter === "today"} onClick={() => setFilter("today")} />
        <StatCard label="Overdue" value={stats?.overdue ?? 0} icon={AlertTriangle} color="#dc2626" active={filter === "overdue"} onClick={() => setFilter("overdue")} />
        <StatCard label="Completed" value={stats?.done ?? 0} icon={CheckCircle2} color="#16a34a" />
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center gap-3 mb-5">
        <div className="flex items-center gap-2 border-2 px-3 py-2 w-full lg:w-72">
          <Search className="w-4 h-4 shrink-0" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tasks..." className="bg-transparent text-sm outline-none w-full font-medium placeholder:text-black/40" />
        </div>
        <div className="flex flex-wrap gap-1.5 flex-1">
          {FILTERS.map((f) => (
            <button key={f.key} onClick={() => setFilter(f.key)} className={cn("border-2 border-black px-3 py-1.5 text-xs font-medium transition-all", filter === f.key ? "bg-[#024BAB] text-white shadow-[2px_2px_0_#000]" : "bg-white hover:bg-[#024BAB]/10")}>
              {f.key === "mine" && <User className="w-3 h-3 inline mr-1 -mt-0.5" />}{f.label}{f.key === "mine" && stats ? ` (${stats.mine})` : ""}
            </button>
          ))}
        </div>
        <div className="flex border-2 border-black bg-white">
          {VIEWS.map(([k, label, Icon]) => (
            <button key={k} aria-label={`${label} view`} title={label} onClick={() => { setView(k); localStorage.setItem("tasks-view", k); }} className={cn("px-3 py-2 text-xs font-medium flex items-center gap-1.5 border-r-2 border-black last:border-r-0 transition-colors", view === k ? "bg-[#024BAB] text-white" : "hover:bg-[#024BAB]/10")}><Icon className="w-4 h-4" /><span className="hidden sm:inline">{label}</span></button>
          ))}
        </div>
        {can("Tasks", "create") && (
          <button onClick={() => open(null)} className="border-2 bg-[#024BAB] text-white px-4 py-2 text-sm flex items-center justify-center gap-1.5"><Plus className="w-4 h-4" /> New Task</button>
        )}
      </div>

      {loading ? (
        <div className="py-20 text-center"><Loader2 className="w-7 h-7 animate-spin mx-auto text-[#024BAB]" /></div>
      ) : view === "calendar" ? (
        <TasksCalendar tasks={tasks} canEdit={canEdit} onOpen={(t) => open(t)} onCreate={(d) => can("Tasks", "create") && open(null, toLocalInput(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 17).toISOString()))} onReschedule={reschedule} />
      ) : view === "insights" ? (
        <TasksInsights tasks={tasks} onOpen={(t) => open(t)} />
      ) : tasks.length === 0 ? (
        <div className="border-2 py-16 text-center">
          <ClipboardList className="w-10 h-10 mx-auto text-black/20 mb-2" />
          <p className="text-sm font-medium uppercase tracking-widest text-black/30">{search || filter ? "No tasks match" : "No tasks yet"}</p>
          {!search && !filter && can("Tasks", "create") && <button onClick={() => open(null)} className="mt-4 border-2 bg-[#024BAB] text-white px-4 py-2 text-sm inline-flex items-center gap-1.5"><Plus className="w-4 h-4" /> Create your first task</button>}
        </div>
      ) : view === "board" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 items-start">
          {STATUSES.map((s) => (
            <div
              key={s.key}
              onDragOver={(e) => { if (dragId) { e.preventDefault(); setOverCol(s.key); } }}
              onDragLeave={() => setOverCol((c) => (c === s.key ? null : c))}
              onDrop={() => { const t = tasks.find((x) => x._id === dragId); if (t && t.status !== s.key) move(t._id, s.key); setDragId(null); setOverCol(null); }}
              className={cn("border-2 border-black bg-black/[0.03] min-h-40 transition-colors", overCol === s.key && "bg-[#FFDE00]/30 outline-dashed outline-2 outline-black")}
            >
              <div className="flex items-center gap-2 px-3 py-2 border-b-2 border-black text-white" style={{ backgroundColor: s.color }}>
                <span className="text-xs font-medium uppercase tracking-widest flex-1">{s.label}</span>
                <span className="text-xs tabular-nums bg-white/25 px-1.5">{byStatus[s.key].length}</span>
              </div>
              <div className="p-2 space-y-2">
                {byStatus[s.key].map((t) => <Card key={t._id} t={t} />)}
                {!byStatus[s.key].length && <p className="text-center text-xs text-black/30 py-6">Drop tasks here</p>}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="border-2 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b-2 border-black bg-[#024BAB]">
                  {["", "Task", "Assigned", "Status"].map((h, i) => <th key={i} className={cn("px-4 py-3 text-[10px] font-medium text-white uppercase tracking-widest text-left", i === 2 && "hidden md:table-cell")}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {tasks.map((t, i) => (
                  <tr key={t._id} onClick={() => open(t)} style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }} className={cn("nb-rise border-b-2 border-black last:border-b-0 cursor-pointer hover:bg-[#FFDE00]/10 transition-colors", i % 2 === 1 && "bg-[#024BAB]/5")}>
                    <td className="pl-4 py-3 w-8" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label="Mark done" disabled={!canEdit} checked={t.status === "done"} onChange={(e) => move(t._id, e.target.checked ? "done" : "todo")} className="accent-[#16a34a] w-4 h-4" />
                    </td>
                    <td className="px-4 py-3">
                      <p className={cn("font-medium", t.status === "done" && "line-through text-black/40")}>{t.title}</p>
                      <Meta t={t} />
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell"><People list={t.assignees} /></td>
                    <td className="px-4 py-3"><Chip color={statusOf(t.status).color}>{statusOf(t.status).label}</Chip></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <TaskDialog
        open={dialog}
        task={editing}
        defaultDue={defaultDue}
        users={users}
        clients={clients}
        onClose={() => setDialog(false)}
        onDelete={can("Tasks", "delete") ? remove : undefined}
        onSaved={() => { setDialog(false); load(); }}
      />
    </AppLayout>
  );
}
