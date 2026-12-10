import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TaskItem } from "@/services/api";
import { dayKey, groupByDay, holidayOf, monthGrid, MONTHS, WEEKDAYS } from "./calendarUtils";
import { priorityOf } from "./taskMeta";

/** Full month calendar of task deadlines. Click a task to open it, an empty day to add one, drag a task to reschedule. */
export function TasksCalendar({ tasks, onOpen, onCreate, onReschedule, canEdit }: { tasks: TaskItem[]; onOpen: (t: TaskItem) => void; onCreate: (day: Date) => void; onReschedule: (t: TaskItem, day: Date) => void; canEdit: boolean }) {
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [drag, setDrag] = useState<TaskItem | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const grid = useMemo(() => monthGrid(ym.y, ym.m), [ym]);
  const byDay = useMemo(() => groupByDay(tasks), [tasks]);
  const today = dayKey(now);
  const step = (d: number) => setYm(({ y, m }) => { const n = new Date(y, m + d, 1); return { y: n.getFullYear(), m: n.getMonth() }; });

  return (
    <div className="border-2 border-black bg-white shadow-[4px_4px_0_#000] nb-rise">
      <div className="flex items-center gap-2 px-4 py-3 border-b-2 border-black bg-[#FFDE00]">
        <h3 className="font-display font-medium text-lg flex-1">{MONTHS[ym.m]} {ym.y}</h3>
        <button onClick={() => setYm({ y: now.getFullYear(), m: now.getMonth() })} className="border-2 border-black bg-white px-3 py-1 text-xs font-medium hover:bg-[#024BAB] hover:text-white transition-colors">Today</button>
        <button aria-label="Previous month" onClick={() => step(-1)} className="w-8 h-8 border-2 border-black bg-white flex items-center justify-center hover:bg-[#024BAB] hover:text-white transition-colors"><ChevronLeft className="w-4 h-4" /></button>
        <button aria-label="Next month" onClick={() => step(1)} className="w-8 h-8 border-2 border-black bg-white flex items-center justify-center hover:bg-[#024BAB] hover:text-white transition-colors"><ChevronRight className="w-4 h-4" /></button>
      </div>
      <div className="grid grid-cols-7 border-b-2 border-black bg-[#024BAB] text-white">
        {WEEKDAYS.map((d) => <div key={d} className="py-2 text-center text-[10px] font-medium uppercase tracking-widest">{d}</div>)}
      </div>
      <div key={`${ym.y}-${ym.m}`} className="grid grid-cols-7 nb-fade">
        {grid.map((d, i) => {
          const k = dayKey(d);
          const list = byDay.get(k) || [];
          const out = d.getMonth() !== ym.m;
          const hol = holidayOf(d);
          return (
            <div
              key={k}
              onClick={() => canEdit && onCreate(d)}
              onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(k); } }}
              onDragLeave={() => setOver((o) => (o === k ? null : o))}
              onDrop={() => { if (drag && dayKey(new Date(drag.dueDate!)) !== k) onReschedule(drag, d); setDrag(null); setOver(null); }}
              className={cn("min-h-[5.5rem] sm:min-h-28 border-r border-b border-black/20 p-1 flex flex-col gap-1 transition-colors", i % 7 === 6 && "border-r-0", out && "bg-black/[0.04]", canEdit && "cursor-pointer hover:bg-[#FFDE00]/15", over === k && "!bg-[#FFDE00]/40")}
            >
              <div className="flex items-center justify-between">
                <span className={cn("text-xs font-medium w-6 h-6 flex items-center justify-center", out && "text-black/30", k === today && "bg-[#024BAB] text-white border-2 border-black")}>{d.getDate()}</span>
                {hol && !out && <span title={hol} className="text-[9px] bg-[#FFDE00] border border-black px-1 truncate max-w-[60%]">{hol}</span>}
              </div>
              {list.slice(0, 3).map((t) => (
                <button
                  key={t._id}
                  draggable={canEdit}
                  onDragStart={() => setDrag(t)}
                  onDragEnd={() => { setDrag(null); setOver(null); }}
                  onClick={(e) => { e.stopPropagation(); onOpen(t); }}
                  title={t.title}
                  className={cn("text-left text-[10px] sm:text-[11px] font-medium border border-black px-1 py-0.5 truncate text-white transition-transform hover:-translate-y-0.5 hover:shadow-[2px_2px_0_#000]", t.status === "done" && "opacity-50 line-through")}
                  style={{ backgroundColor: t.status === "done" ? "#16a34a" : priorityOf(t.priority).color }}
                >
                  {t.title}
                </button>
              ))}
              {list.length > 3 && <span className="text-[10px] font-medium text-black/60">+{list.length - 3} more</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
