import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { TaskItem } from "@/services/api";
import { PRIORITIES, STATUSES, fmtDue, isOverdue } from "./taskMeta";

const day = (d: Date | string) => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };

function Panel({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("border-2 border-black bg-white shadow-[4px_4px_0_#000] nb-rise", className)}>
      <div className="px-4 py-2.5 border-b-2 border-black bg-[#FFDE00]"><h3 className="text-xs font-medium uppercase tracking-widest">{title}</h3></div>
      <div className="p-4">{children}</div>
    </div>
  );
}

/** Bar that grows from 0 on mount. */
function Bar({ pct, color, label, value, sub }: { pct: number; color: string; label: string; value: number | string; sub?: string }) {
  const [w, setW] = useState(0);
  useEffect(() => { const id = requestAnimationFrame(() => setW(pct)); return () => cancelAnimationFrame(id); }, [pct]);
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs font-medium"><span className="truncate pr-2">{label}</span><span className="tabular-nums shrink-0">{value}{sub && <span className="text-red-600 ml-1.5">{sub}</span>}</span></div>
      <div className="h-3 border-2 border-black bg-white"><div className="h-full transition-[width] duration-700 ease-out" style={{ width: `${w}%`, backgroundColor: color }} /></div>
    </div>
  );
}

export function TasksInsights({ tasks, onOpen }: { tasks: TaskItem[]; onOpen: (t: TaskItem) => void }) {
  const d = useMemo(() => {
    const total = tasks.length;
    const done = tasks.filter((t) => t.status === "done");
    const open = tasks.filter((t) => t.status !== "done");
    const overdue = open.filter(isOverdue).sort((a, b) => +new Date(a.dueDate!) - +new Date(b.dueDate!));
    const cycle = done.filter((t) => t.completedAt).map((t) => (+new Date(t.completedAt!) - +new Date(t.createdAt)) / 86400000);
    const avg = cycle.length ? cycle.reduce((a, b) => a + b, 0) / cycle.length : null;

    const people = new Map<string, { name: string; open: number; late: number; done: number }>();
    for (const t of tasks) {
      for (const a of t.assignees.length ? t.assignees : [{ _id: "none", name: "Unassigned" }]) {
        const p = people.get(a._id) || { name: a.name, open: 0, late: 0, done: 0 };
        if (t.status === "done") p.done++; else { p.open++; if (isOverdue(t)) p.late++; }
        people.set(a._id, p);
      }
    }
    const today = day(new Date());
    const trend = Array.from({ length: 14 }, (_, i) => {
      const k = today - (13 - i) * 86400000;
      return { k, created: tasks.filter((t) => day(t.createdAt) === k).length, done: done.filter((t) => t.completedAt && day(t.completedAt) === k).length };
    });
    return { total, done: done.length, open: open.length, overdue, avg, people: [...people.values()].sort((a, b) => b.open - a.open).slice(0, 8), trend, trendMax: Math.max(1, ...trend.flatMap((t) => [t.created, t.done])) };
  }, [tasks]);

  const rate = d.total ? Math.round((d.done / d.total) * 100) : 0;
  const count = (f: (t: TaskItem) => boolean) => tasks.filter(f).length;

  if (!tasks.length) return <div className="border-2 py-16 text-center text-sm font-medium uppercase tracking-widest text-black/30">No tasks to analyse yet</div>;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      <Panel title="Overview" className="xl:col-span-4">
        <div className="grid grid-cols-2 gap-3 text-center">
          {[["Completion", `${rate}%`, "#16a34a"], ["Open", d.open, "#024BAB"], ["Overdue", d.overdue.length, "#dc2626"], ["Avg. days to finish", d.avg === null ? "-" : d.avg.toFixed(1), "#f59e0b"]].map(([l, v, c]) => (
            <div key={String(l)} className="border-2 border-black p-3"><p className="text-2xl font-medium tabular-nums" style={{ color: String(c) }}>{v}</p><p className="text-[10px] uppercase tracking-widest text-black/50">{l}</p></div>
          ))}
        </div>
        <div className="mt-4"><Bar pct={rate} color="#16a34a" label="Completed" value={`${d.done}/${d.total}`} /></div>
      </Panel>

      <Panel title="By status" className="xl:col-span-4">
        <div className="space-y-3">
          {STATUSES.map((s) => <Bar key={s.key} pct={(count((t) => t.status === s.key) / d.total) * 100} color={s.color} label={s.label} value={count((t) => t.status === s.key)} />)}
        </div>
      </Panel>

      <Panel title="By priority" className="xl:col-span-4">
        <div className="space-y-3">
          {PRIORITIES.map((p) => <Bar key={p.key} pct={(count((t) => t.priority === p.key && t.status !== "done") / Math.max(1, d.open)) * 100} color={p.color} label={`${p.label} (open)`} value={count((t) => t.priority === p.key && t.status !== "done")} />)}
        </div>
      </Panel>

      <Panel title="Last 14 days: created vs completed" className="xl:col-span-7">
        <div className="flex items-end gap-1.5 h-36">
          {d.trend.map((t, i) => (
            <div key={t.k} className="flex-1 flex flex-col justify-end items-center gap-0.5 h-full" title={`${new Date(t.k).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}: ${t.created} created, ${t.done} done`}>
              <div className="w-full flex items-end gap-px flex-1">
                <div className="flex-1 bg-[#024BAB] border border-black nb-grow" style={{ height: `${(t.created / d.trendMax) * 100}%`, animationDelay: `${i * 30}ms` }} />
                <div className="flex-1 bg-[#16a34a] border border-black nb-grow" style={{ height: `${(t.done / d.trendMax) * 100}%`, animationDelay: `${i * 30 + 15}ms` }} />
              </div>
              <span className="text-[9px] text-black/40">{new Date(t.k).getDate()}</span>
            </div>
          ))}
        </div>
        <div className="flex gap-4 mt-2 text-[11px] font-medium"><span className="flex items-center gap-1.5"><span className="w-3 h-3 border-2 border-black bg-[#024BAB]" />Created</span><span className="flex items-center gap-1.5"><span className="w-3 h-3 border-2 border-black bg-[#16a34a]" />Completed</span></div>
      </Panel>

      <Panel title="Team workload" className="xl:col-span-5">
        <div className="space-y-3">
          {d.people.map((p) => <Bar key={p.name} pct={(p.open / Math.max(1, d.people[0].open)) * 100} color="#024BAB" label={p.name} value={`${p.open} open`} sub={p.late ? `${p.late} late` : undefined} />)}
        </div>
      </Panel>

      <Panel title={`Overdue (${d.overdue.length})`} className="xl:col-span-12">
        {d.overdue.length === 0 ? <p className="text-sm text-black/40">Nothing overdue.</p> : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
            {d.overdue.slice(0, 9).map((t) => (
              <button key={t._id} onClick={() => onOpen(t)} className="nb-rise text-left border-2 border-black/30 px-3 py-2 hover:border-black hover:shadow-[3px_3px_0_#000] hover:-translate-y-0.5 transition-all">
                <p className="text-sm font-medium truncate">{t.title}</p>
                <p className="text-[11px] text-red-600 font-medium">Was due {fmtDue(t.dueDate)} · {t.assignees.map((a) => a.name).join(", ") || "Unassigned"}</p>
              </button>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
