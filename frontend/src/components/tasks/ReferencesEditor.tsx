import { useRef, useState } from "react";
import { Upload, Link2, StickyNote, X, FileText, Film, Image as ImageIcon, Music, Loader2, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { uploadAPI, type TaskAttachment } from "@/services/api";
import { useNotify } from "@/components/ui/Notification";
import { kindFromFile, fmtSize } from "./taskMeta";

const ICON = { file: FileText, image: ImageIcon, video: Film, audio: Music, link: Link2, note: StickyNote };

export function AttachmentCard({ a, onRemove }: { a: TaskAttachment; onRemove?: () => void }) {
  const Icon = ICON[a.kind] || FileText;
  const open = a.kind !== "note" && a.url ? { href: a.url, target: "_blank", rel: "noopener noreferrer" } : {};
  return (
    <div className="nb-rise border-2 border-black bg-white flex flex-col overflow-hidden group relative">
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label="Remove" className="absolute top-1 right-1 z-10 w-6 h-6 bg-white border-2 border-black flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity hover:bg-red-500 hover:text-white">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
      {a.kind === "image" && <img src={a.url} alt={a.name} loading="lazy" className="h-24 w-full object-cover border-b-2 border-black" />}
      {a.kind === "video" && <video src={a.url} controls preload="metadata" className="h-24 w-full object-cover border-b-2 border-black bg-black" />}
      {a.kind === "audio" && <audio src={a.url} controls className="w-full h-10 border-b-2 border-black" />}
      <a {...open} className={cn("flex items-start gap-2 p-2 text-xs", open.href && "hover:bg-[#024BAB]/10")}>
        <Icon className="w-4 h-4 shrink-0 mt-0.5 text-[#024BAB]" />
        <span className="min-w-0 flex-1">
          <span className="block font-medium truncate">{a.name || a.url || "Note"}</span>
          {a.kind === "note" ? <span className="block text-black/60 whitespace-pre-line line-clamp-3">{a.note}</span> : <span className="block text-black/40 truncate">{a.kind === "link" ? a.url : fmtSize(a.size)}</span>}
        </span>
        {open.href && <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 text-black/40" />}
      </a>
    </div>
  );
}

/** Photos, videos, files, links and notes attached to a task. */
export function ReferencesEditor({ value, onChange }: { value: TaskAttachment[]; onChange: (v: TaskAttachment[]) => void }) {
  const notify = useNotify();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [drag, setDrag] = useState(false);
  const [link, setLink] = useState("");
  const [note, setNote] = useState("");

  const add = (items: TaskAttachment[]) => onChange([...value, ...items]);

  const upload = async (files: FileList | File[]) => {
    const list = Array.from(files);
    setBusy((n) => n + list.length);
    const done: TaskAttachment[] = [];
    await Promise.all(
      list.map(async (f) => {
        try {
          const r = await uploadAPI.upload(f);
          done.push({ kind: kindFromFile(f), name: f.name, url: r.url, size: f.size });
        } catch (e: any) {
          notify.error(`${f.name} failed`, e.message);
        } finally {
          setBusy((n) => n - 1);
        }
      }),
    );
    if (done.length) onChange([...value, ...done]);
  };

  const addLink = () => {
    let u = link.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    try {
      const host = new URL(u).hostname;
      add([{ kind: "link", name: host, url: u }]);
      setLink("");
    } catch {
      notify.error("Invalid link", "Enter a full web address.");
    }
  };

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files); }}
        onClick={() => input.current?.click()}
        className={cn("border-2 border-dashed border-black p-5 text-center cursor-pointer transition-all", drag ? "bg-[#FFDE00]/30 scale-[1.01]" : "bg-white hover:bg-[#024BAB]/5")}
      >
        <input ref={input} type="file" multiple hidden onChange={(e) => { if (e.target.files?.length) upload(e.target.files); e.target.value = ""; }} />
        {busy ? <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#024BAB]" /> : <Upload className="w-6 h-6 mx-auto text-[#024BAB]" />}
        <p className="text-sm font-medium mt-1">{busy ? `Uploading ${busy}...` : "Drop photos, videos or files here, or click to browse"}</p>
        <p className="text-xs text-black/50">Images, video, audio, PDF, Office docs, CSV, ZIP</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="flex gap-2">
          <input value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addLink())} placeholder="Paste a link (Drive, YouTube, website...)" className="border-2 flex-1 min-w-0 px-3 py-2 text-sm" />
          <button type="button" onClick={addLink} className="border-2 bg-[#024BAB] text-white px-3 text-sm flex items-center gap-1"><Link2 className="w-4 h-4" /> Add</button>
        </div>
        <div className="flex gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), note.trim() && (add([{ kind: "note", name: note.trim().slice(0, 40), url: "", note: note.trim() }]), setNote("")))} placeholder="Add a quick note" className="border-2 flex-1 min-w-0 px-3 py-2 text-sm" />
          <button type="button" onClick={() => { if (note.trim()) { add([{ kind: "note", name: note.trim().slice(0, 40), url: "", note: note.trim() }]); setNote(""); } }} className="border-2 bg-white px-3 text-sm flex items-center gap-1"><StickyNote className="w-4 h-4" /> Add</button>
        </div>
      </div>

      {value.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
          {value.map((a, i) => (
            <AttachmentCard key={a._id || a.url + i} a={a} onRemove={() => onChange(value.filter((_, j) => j !== i))} />
          ))}
        </div>
      )}
    </div>
  );
}
