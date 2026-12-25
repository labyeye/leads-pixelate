import { useState } from "react";
import { meetingsAPI } from "@/services/api";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";
import { BookMeetingDialog, timeText } from "./BookMeetingDialog";

const STATUS: Record<string, [string, string]> = {
  scheduled: ["Scheduled", "bg-blue-100"],
  completed: ["Completed", "bg-green-100"],
  no_show: ["No-show", "bg-orange-100"],
  cancelled: ["Cancelled", "bg-red-100"],
};
const BTN = "border-2 border-black bg-white px-2 py-1 text-xs hover:bg-muted disabled:opacity-50";

export function MeetingCard({ meeting: m, onChange, showDate }: { meeting: any; onChange: () => void; showDate?: boolean }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const ended = new Date(m.end) < new Date();

  const act = async (action: string, ask?: string) => {
    if (ask && !window.confirm(ask)) return;
    setBusy(true);
    try {
      const res = await meetingsAPI.update(m._id, { action });
      if (res.data.whatsappError) toast({ title: "WhatsApp not sent", description: res.data.whatsappError, variant: "destructive" });
      onChange();
    } catch (e: any) {
      toast({ title: "Couldn't update meeting", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-2 border-black bg-white p-3 text-sm space-y-1">
      <div className="flex items-start gap-2">
        <p className="font-medium mr-auto">{m.title}</p>
        <span className={cn("border border-black px-1.5 text-[11px]", STATUS[m.status][1])}>{STATUS[m.status][0]}</span>
      </div>
      <p className="text-xs text-muted-foreground">
        {showDate && `${new Date(m.start).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })} · `}
        {timeText(m.start)} – {timeText(m.end)} · {m.lead?.name || "Deleted lead"} · with {m.host?.name}
      </p>
      {m.status === "scheduled" && m.sendWhatsApp && !m.whatsappError && (
        <p className={cn("text-xs font-medium", m.response === "accepted" ? "text-green-700" : m.response === "declined" ? "text-red-600" : "text-muted-foreground")}>
          {m.response === "accepted" ? "Accepted by lead" : m.response === "declined" ? "Declined by lead: reschedule or cancel" : "Waiting for the lead's reply"}
        </p>
      )}
      {m.whatsappError && <p className="text-xs text-red-600">WhatsApp: {m.whatsappError}</p>}
      {m.status === "scheduled" && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {!ended && (
            <>
              <a className={cn(BTN, "bg-[#024BAB] text-white")} href={m.meetLink} target="_blank" rel="noreferrer">Join</a>
              <button className={BTN} onClick={() => { navigator.clipboard.writeText(m.meetLink); toast({ title: "Link copied" }); }}>Copy link</button>
              <button className={BTN} disabled={busy} onClick={() => setMoving(true)}>Reschedule</button>
              <button className={BTN} disabled={busy} onClick={() => act("resend")}>Resend WhatsApp</button>
              <button className={BTN} disabled={busy} onClick={() => act("cancel", "Cancel this meeting and tell the lead?")}>Cancel</button>
            </>
          )}
          {new Date(m.start) < new Date() && (
            <>
              <button className={BTN} disabled={busy} onClick={() => act("completed")}>Mark completed</button>
              <button className={BTN} disabled={busy} onClick={() => act("no_show")}>No-show</button>
            </>
          )}
        </div>
      )}
      {moving && <BookMeetingDialog meeting={m} lead={m.lead} onClose={() => setMoving(false)} onSaved={onChange} />}
    </div>
  );
}
