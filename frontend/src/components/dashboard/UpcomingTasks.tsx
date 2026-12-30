import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarClock, ListChecks } from "lucide-react";
import { cn } from "@/lib/utils";
import { tasksAPI, type TaskItem } from "@/services/api";
import { Chip } from "@/components/tasks/taskUi";
import { fmtDue, isOverdue, priorityOf, statusOf } from "@/components/tasks/taskMeta";
import { ContentSkeleton } from "@/components/ui/content-skeleton";

/** Dashboard panel: the open tasks that need attention first (overdue, then soonest due). */
export function UpcomingTasks({ className }: { className?: string }) {
  const [tasks, setTasks] = useState<TaskItem[] | null>(null);
  useEffect(() => {
    tasksAPI.getAll({ assignee: "me", limit: "200" }).then((r) => setTasks(r.data.filter((t) => t.status !== "done"))).catch(() => setTasks([]));
  }, []);

  const rows = [...(tasks || [])]
    .sort((a, b) => (a.dueDate ? +new Date(a.dueDate) : Infinity) - (b.dueDate ? +new Date(b.dueDate) : Infinity))
    .slice(0, 6);

  return (
    <div className={cn("border-2 border-black bg-white shadow-[4px_4px_0_#000] nb-rise flex flex-col", className)}>
      <div className="flex items-center gap-2 px-4 py-3 border-b-2 border-black bg-[#024BAB] text-white">
        <ListChecks className="w-4 h-4" />
        <h3 className="font-display font-medium text-base flex-1">My Tasks</h3>
        <Link to="/tasks" className="text-xs font-medium border-2 border-white px-2 py-0.5 hover:bg-white hover:text-[#024BAB] transition-colors">View all →</Link>
      </div>
      <div className="p-3 space-y-2 flex-1">
        {tasks === null && <ContentSkeleton rows={3} />}
        {tasks && rows.length === 0 && <p className="text-sm text-black/40 py-8 text-center">Nothing pending. Nice work!</p>}
        {rows.map((t, i) => (
          <Link key={t._id} to={`/tasks?open=${t._id}`} style={{ animationDelay: `${i * 50}ms` }} className="nb-rise flex items-center gap-3 border-2 border-black/20 px-3 py-2 hover:border-black hover:-translate-y-0.5 hover:shadow-[3px_3px_0_#000] transition-all">
            <span className="w-2.5 h-8 shrink-0 border border-black" style={{ backgroundColor: priorityOf(t.priority).color }} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium truncate">{t.title}</p>
              <p className={cn("text-[11px] flex items-center gap-1", isOverdue(t) ? "text-red-600 font-medium" : "text-black/50")}><CalendarClock className="w-3 h-3" />{fmtDue(t.dueDate)}</p>
            </div>
            <Chip color={statusOf(t.status).color}>{statusOf(t.status).label}</Chip>
          </Link>
        ))}
      </div>
    </div>
  );
}
