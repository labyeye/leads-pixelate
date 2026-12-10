import { useEffect, useMemo, useState } from "react";
import { Search, Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { tasksAPI, type TaskLibraryItem } from "@/services/api";

type Lib = Awaited<ReturnType<typeof tasksAPI.getLibrary>>["data"];
let cache: Promise<Lib> | null = null;

/** One fetch per page load, shared by every picker. */
export function useTaskLibrary() {
  const [lib, setLib] = useState<Lib | null>(null);
  useEffect(() => {
    cache ??= tasksAPI.getLibrary().then((r) => r.data);
    cache.then(setLib).catch(() => (cache = null));
  }, []);
  return lib;
}

/** Renders {{vars}} with sample values so a template can be judged before it is chosen. */
export const SAMPLE: Record<string, string> = {
  recipient_name: "Rahul",
  task_title: "Send quotation to Sharma Traders",
  task_description: "Share the revised quote with GST details.",
  due_date: "12 Dec, 5:00 pm",
  priority: "High",
  status: "In Progress",
  assignee_names: "Priya",
  created_by: "Admin",
  client_name: "Sharma Traders",
  company: "Your Company",
  task_link: "https://app/tasks",
  comment: "Please check the attached file.",
};
export const preview = (t: string) => t.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => SAMPLE[k] ?? `{{${k}}}`);

export function TemplatePicker({ channel, selected, onPick }: { channel: "email" | "whatsapp"; selected?: string; onPick: (t: TaskLibraryItem) => void }) {
  const lib = useTaskLibrary();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const cats = useMemo(() => ["All", ...Array.from(new Set((lib?.library || []).map((t) => t.category)))], [lib]);
  const list = (lib?.library || []).filter((t) => (cat === "All" || t.category === cat) && (t.name + t.category).toLowerCase().includes(q.toLowerCase()));

  if (!lib) return <div className="py-8 text-center"><Loader2 className="w-5 h-5 animate-spin mx-auto text-[#024BAB]" /></div>;
  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="flex items-center gap-2 border-2 px-3 py-1.5 sm:w-56">
          <Search className="w-4 h-4 shrink-0" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search templates" className="bg-transparent text-sm outline-none w-full" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {cats.map((c) => (
            <button key={c} type="button" onClick={() => setCat(c)} className={cn("border-2 border-black px-2.5 py-1 text-xs font-medium transition-colors", cat === c ? "bg-[#024BAB] text-white" : "bg-white hover:bg-[#024BAB]/10")}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {list.map((t, i) => {
          const on = selected === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => onPick(t)}
              style={{ animationDelay: `${i * 40}ms` }}
              className={cn("nb-rise text-left border-2 border-black p-3 bg-white transition-all hover:-translate-y-0.5 hover:shadow-[3px_3px_0_#000]", on && "bg-[#024BAB]/10 shadow-[3px_3px_0_#000]")}
            >
              <div className="flex items-center gap-2 mb-1">
                <span className="text-base">{t.emoji}</span>
                <span className="text-sm font-medium flex-1">{t.name}</span>
                {on && <Check className="w-4 h-4 text-[#024BAB]" />}
              </div>
              <p className="text-[10px] uppercase tracking-widest text-black/50 mb-1.5">{t.category}</p>
              {channel === "email" && <p className="text-xs font-medium mb-1 truncate">{preview(t.subject)}</p>}
              <p className="text-xs text-black/60 whitespace-pre-line line-clamp-4">{preview(channel === "email" ? t.email : t.whatsapp)}</p>
            </button>
          );
        })}
        {!list.length && <p className="text-sm text-black/50 col-span-full text-center py-6">No templates match.</p>}
      </div>
    </div>
  );
}
