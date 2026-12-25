import { useState } from "react";
import { FileText, Loader2, Paperclip, Trash2 } from "lucide-react";
import { leadsAPI, uploadAPI } from "@/services/api";
import { useToast } from "@/components/ui/use-toast";
import { usePermission } from "@/hooks/usePermission";
import { getStatusLabel } from "./statusConstants";

const BTN = "border-2 border-black bg-white px-2 py-1 text-xs hover:bg-muted disabled:opacity-50";

// Score, duplicates + merge, files and the WhatsApp opt-out of one lead.
export function LeadExtras({ lead, onRefresh }: { lead: any; onRefresh: () => void }) {
  const { toast } = useToast();
  const { can } = usePermission();
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<any>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast({ title: done });
      onRefresh();
    } catch (e: any) {
      toast({ title: "Couldn't do that", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  const upload = (files: FileList | null) =>
    files?.length &&
    run(async () => {
      for (const f of Array.from(files)) {
        const { url } = await uploadAPI.upload(f);
        await leadsAPI.addFile(lead._id, { url, name: f.name });
      }
    }, "File added");

  const stopped: string = lead.whatsappOptOut || "";
  return (
    <div className="space-y-3 my-3 text-xs">
      {typeof lead.score === "number" && (
        <p>
          <b>Score {lead.score}/100</b>
          {lead.scoreReasons?.length > 0 && <span className="text-muted-foreground"> · {lead.scoreReasons.join(", ")}</span>}
        </p>
      )}

      {lead.duplicates?.length > 0 && (
        <div className="border-2 border-black bg-orange-50 p-2 space-y-2">
          <p className="font-medium">Same phone number on {lead.duplicates.length} other lead(s)</p>
          {lead.duplicates.map((d: any) => (
            <div key={d._id} className="flex items-center gap-2">
              <span className="flex-1 min-w-0 truncate">
                {d.name} · {d.source} · {getStatusLabel(d.status)} · {d.assignedTo?.name || "Unassigned"}
              </span>
              {can("Leads", "delete") && (
                <button
                  className={BTN}
                  disabled={busy}
                  onClick={() =>
                    window.confirm(`Merge "${d.name}" into "${lead.name}"? Notes, history, files and calls move here, and "${d.name}" goes to Trash.`) &&
                    run(() => leadsAPI.merge(lead._id, d._id), "Leads merged")
                  }
                >
                  Merge into this
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <div>
        <div className="flex items-center gap-2 mb-1">
          <p className="font-medium flex-1">Files</p>
          <label className={`${BTN} cursor-pointer inline-flex items-center gap-1`}>
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Paperclip className="w-3 h-3" />} Add file
            <input
              type="file"
              multiple
              className="hidden"
              disabled={busy}
              onChange={(e) => {
                upload(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        {(lead.files || []).map((f: any) => (
          <div key={f._id} className="flex items-center gap-2 py-1">
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <a href={f.url} target="_blank" rel="noreferrer" className="flex-1 min-w-0 truncate underline">{f.name}</a>
            <span className="text-muted-foreground">{f.addedBy?.name}</span>
            <button
              title="Remove file"
              disabled={busy}
              onClick={() => window.confirm(`Remove "${f.name}"?`) && run(() => leadsAPI.removeFile(lead._id, f._id))}
            >
              <Trash2 className="w-3.5 h-3.5 text-red-600" />
            </button>
          </div>
        ))}
      </div>

      {lead.phone && lead.whatsappOptOut !== undefined && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 accent-black"
            checked={!!stopped}
            disabled={busy || stopped === "customer"}
            onChange={(e) => run(() => leadsAPI.setOptOut(lead._id, e.target.checked))}
          />
          <span>
            Don't send automatic or bulk WhatsApp
            {stopped === "customer" && <span className="text-red-600"> · they replied STOP, and can reply START to resume</span>}
          </span>
        </label>
      )}
    </div>
  );
}
