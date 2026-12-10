import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { tasksAPI, type TaskItem } from "@/services/api";
import { dayKey, groupByDay, holidayOf, monthGrid, monthRange, MONTHS, WEEKDAYS } from "@/components/tasks/calendarUtils";
import { statusOf } from "@/components/tasks/taskMeta";

const SW = { holiday: "#FFDE00", deadline: "#dc2626", done: "#16a34a", today: "#024BAB" };

/** Small month calendar for the dashboard: task deadlines, completed days and fixed holidays. */
export function MiniCalendar({ canCreate }: { canCreate: boolean }) {
  const nav = useNavigate();
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [sel, setSel] = useState<string>(dayKey(now));

  useEffect(() => {
    let live = true;
    tasksAPI.getAll({ ...monthRange(ym.y, ym.m), limit: "500" }).then((r) => live && setTasks(r.data)).catch(() => live && setTasks([]));
    return () => { live = false; };
  }, [ym]);

  const grid = useMemo(() => monthGrid(ym.y, ym.m), [ym]);
  const byDay = useMemo(() => groupByDay(tasks), [tasks]);
  const today = dayKey(now);
  const step = (d: number) => setYm(({ y, m }) => { const n = new Date(y, m + d, 1); return { y: n.getFullYear(), m: n.getMonth() }; });
  const picked = byDay.get(sel) || [];
  const pickedHoliday = holidayOf(new Date(sel + "T00:00:00"));

  return (
    <div className="border-2 border-black bg-white shadow-[4px_4px_0_#000] nb-rise">
      <div className="flex items-center gap-2 px-4 py-3 border-b-2 border-black bg-[#FFDE00]">
        <h3 className="font-display font-medium text-base flex-1">Calendar</h3>
        {canCreate && (
          <button onClick={() => nav("/tasks?new=1")} className="border-2 border-black bg-[#024BAB] text-white px-2.5 py-1 text-xs font-medium flex items-center gap-1 hover:-translate-y-0.5 transition-transform">
            <Plus className="w-3.5 h-3.5" /> Add Task
          </button>
        )}
      </div>

      <div className="p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <p className="text-lg font-medium leading-none">{MONTHS[ym.m]}</p>
            <p className="text-xs text-black/50 mt-0.5">{ym.y}</p>
          </div>
          <div className="flex gap-1.5">
            <button aria-label="Previous month" onClick={() => step(-1)} className="w-8 h-8 border-2 border-black flex items-center justify-center hover:bg-[#024BAB] hover:text-white transition-colors"><ChevronLeft className="w-4 h-4" /></button>
            <button aria-label="Next month" onClick={() => step(1)} className="w-8 h-8 border-2 border-black flex items-center justify-center hover:bg-[#024BAB] hover:text-white transition-colors"><ChevronRight className="w-4 h-4" /></button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 mb-1">
          {WEEKDAYS.map((d) => <div key={d} className="text-center text-[10px] font-medium uppercase tracking-wider text-black/50">{d.slice(0, 2)}</div>)}
        </div>

        <div key={`${ym.y}-${ym.m}`} className="grid grid-cols-7 gap-1 nb-fade">
          {grid.map((d) => {
            const k = dayKey(d);
            const list = byDay.get(k) || [];
            const open = list.filter((t) => t.status !== "done");
            const out = d.getMonth() !== ym.m;
            const hol = holidayOf(d);
            const kind = k === today ? "today" : open.length ? "deadline" : list.length ? "done" : hol ? "holiday" : null;
            return (
              <button
                key={k}
                onClick={() => setSel(k)}
                title={[hol, list.length ? `${list.length} task${list.length > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ") || undefined}
                className={cn(
                  "relative aspect-square text-xs font-medium border-2 flex items-center justify-center transition-all hover:-translate-y-0.5 hover:shadow-[2px_2px_0_#000]",
                  out ? "border-black/10 text-black/25" : "border-black/30",
                  kind && !out && "border-black text-white",
                  kind === "holiday" && "!text-black",
                  sel === k && "outline outline-2 outline-offset-1 outline-black",
                )}
                style={kind && !out ? { backgroundColor: SW[kind] } : undefined}
              >
                {d.getDate()}
                {!out && list.length > 0 && k === today && <span className="absolute bottom-0.5 w-1 h-1 bg-white" />}
                {!out && hol && kind !== "holiday" && <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 bg-[#FFDE00] border border-black" />}
              </button>
            );
          })}
        </div>

        <div className="mt-3 border-t-2 border-black pt-3 min-h-[3.5rem] space-y-1.5">
          <p className="text-[10px] font-medium uppercase tracking-widest text-black/50">
            {new Date(sel + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" })}
            {pickedHoliday ? ` · ${pickedHoliday}` : ""}
          </p>
          {picked.length === 0 && <p className="text-xs text-black/40">No deadlines.</p>}
          {picked.slice(0, 4).map((t) => (
            <Link key={t._id} to={`/tasks?open=${t._id}`} className="nb-rise flex items-center gap-2 border-2 border-black/20 px-2 py-1 text-xs hover:border-black hover:bg-[#024BAB]/5 transition-colors">
              <span className="w-2 h-2 shrink-0" style={{ backgroundColor: statusOf(t.status).color }} />
              <span className={cn("flex-1 truncate font-medium", t.status === "done" && "line-through text-black/40")}>{t.title}</span>
            </Link>
          ))}
          {picked.length > 4 && <Link to="/tasks" className="text-xs font-medium underline">+{picked.length - 4} more</Link>}
        </div>

        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1.5">
          {([["Holiday", SW.holiday], ["Deadline", SW.deadline], ["Done", SW.done], ["Today", SW.today]] as const).map(([l, c]) => (
            <span key={l} className="flex items-center gap-1.5 text-[11px] font-medium"><span className="w-3 h-3 border-2 border-black" style={{ backgroundColor: c }} />{l}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
