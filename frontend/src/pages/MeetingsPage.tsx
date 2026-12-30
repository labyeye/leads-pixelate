import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { AppLayout } from "@/components/layout/AppLayout";
import { meetingsAPI } from "@/services/api";
import { MeetingCard } from "@/components/meetings/MeetingCard";
import { MeetingSetup } from "@/components/meetings/MeetingSetup";
import { dayKey, timeText } from "@/components/meetings/BookMeetingDialog";
import { cn } from "@/lib/utils";
import { ContentSkeleton } from "@/components/ui/content-skeleton";

export default function MeetingsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "setup" ? "setup" : "calendar";
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [day, setDay] = useState(dayKey(new Date()));
  const [list, setList] = useState<any[]>([]);
  const [error, setError] = useState("");

  const [loading, setLoading] = useState(true);
  const load = useCallback(() => {
    const to = new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59);
    meetingsAPI
      .list({ from: month.toISOString(), to: to.toISOString() })
      .then((r) => {
        setList(r.data);
        setError("");
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [month]);
  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  const byDay: Record<string, any[]> = {};
  list.forEach((m) => (byDay[dayKey(new Date(m.start))] ||= []).push(m));
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array(month.getDay()).fill(null),
    ...Array.from({ length: count }, (_, i) => i + 1),
  ];
  const shift = (n: number) => {
    const next = new Date(month.getFullYear(), month.getMonth() + n, 1);
    setMonth(next);
    setDay(dayKey(next));
  };

  return (
    <AppLayout title="Meetings">
      <div className="p-3 md:p-4 space-y-3">
        <div className="flex gap-2">
          {([["calendar", "Calendar"], ["setup", "Setup & guide"]] as const).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setParams({ tab: k })}
              className={cn("px-3 py-1.5 text-sm font-medium border-2 border-black", tab === k ? "bg-[#024BAB] text-white" : "bg-white")}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "setup" ? (
          <MeetingSetup />
        ) : (
          <div className="grid lg:grid-cols-[2fr_1fr] gap-4 items-start">
            <div className="border-2 border-black bg-white p-3">
              <div className="flex items-center gap-3 mb-2">
                <button aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft className="w-5 h-5" /></button>
                <p className="font-medium">{month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</p>
                <button aria-label="Next month" onClick={() => shift(1)}><ChevronRight className="w-5 h-5" /></button>
              </div>
              <div className="grid grid-cols-7 gap-1 text-xs">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                  <p key={d} className="text-center text-muted-foreground">{d}</p>
                ))}
                {cells.map((n, i) => {
                  if (!n) return <div key={`e${i}`} />;
                  const key = dayKey(new Date(month.getFullYear(), month.getMonth(), n));
                  const items = byDay[key] || [];
                  return (
                    <button
                      key={key}
                      onClick={() => setDay(key)}
                      className={cn("min-h-16 border p-1 text-left align-top", day === key ? "border-2 border-black bg-blue-50" : "border-slate-200")}
                    >
                      <span className={cn(key === dayKey(new Date()) && "font-bold text-[#024BAB]")}>{n}</span>
                      {items.slice(0, 2).map((m) => (
                        <span key={m._id} className={cn("block truncate text-[10px]", m.status === "cancelled" && "line-through text-muted-foreground")}>
                          {timeText(m.start)} {m.lead?.name}
                        </span>
                      ))}
                      {items.length > 2 && <span className="block text-[10px]">+{items.length - 2}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-2">
              <p className="font-medium">
                {new Date(`${day}T00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
              </p>
              {error && <p className="text-sm text-red-600">{error}</p>}
              {loading && <ContentSkeleton rows={3} />}
              {!loading && !(byDay[day] || []).length && <p className="text-sm text-muted-foreground">No meetings. Book one from a lead.</p>}
              {(byDay[day] || []).map((m) => (
                <MeetingCard key={m._id} meeting={m} onChange={load} />
              ))}
            </div>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
