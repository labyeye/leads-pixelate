import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { meetingsAPI } from "@/services/api";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const timeText = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const FIELD = "w-full h-9 border-2 border-black bg-white px-2 text-sm";

// Books a new meeting for `lead`, or moves `meeting` to another time.
export function BookMeetingDialog({
  lead,
  meeting,
  onClose,
  onSaved,
}: {
  lead?: any;
  meeting?: any;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [setup, setSetup] = useState<any>(null);
  const [host, setHost] = useState<string>(meeting?.host?._id || "");
  const [date, setDate] = useState(dayKey(new Date()));
  const [duration, setDuration] = useState(30);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slot, setSlot] = useState("");
  const [title, setTitle] = useState(`Meeting with ${lead?.name || ""}`);
  const [notes, setNotes] = useState("");
  const [sendWhatsApp, setSendWhatsApp] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const requestId = useRef(crypto.randomUUID());

  useEffect(() => {
    meetingsAPI
      .setup()
      .then(({ data }) => {
        setSetup(data);
        setDuration(
          meeting
            ? (+new Date(meeting.end) - +new Date(meeting.start)) / 60000
            : data.settings.duration,
        );
        setHost(
          (h) => h || (data.hosts.find((x: any) => x._id === data.userId) || data.hosts[0])?._id || "",
        );
      })
      .catch((e) => setError(e.message));
  }, [meeting]);

  useEffect(() => {
    if (!setup || !host) return;
    let stale = false;
    setSlots(null);
    setSlot("");
    setError("");
    meetingsAPI
      .slots({ host, date, duration: String(duration), ...(meeting ? { exclude: meeting._id } : {}) })
      .then((r) => !stale && setSlots(r.data))
      .catch((e) => {
        if (stale) return;
        setSlots([]);
        setError(e.message);
      });
    return () => {
      stale = true;
    };
  }, [setup, host, date, duration, meeting]);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const res = meeting
        ? await meetingsAPI.update(meeting._id, { action: "reschedule", start: slot, duration })
        : await meetingsAPI.book({
            lead: lead._id,
            host,
            start: slot,
            duration,
            title,
            notes,
            sendWhatsApp,
            requestId: requestId.current,
          });
      const wa = res.data.whatsappError;
      toast({
        title: meeting ? "Meeting moved" : "Meeting booked",
        description: wa ? `WhatsApp not sent: ${wa}` : res.data.meetLink,
      });
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="border-2 border-black max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{meeting ? "Reschedule meeting" : "Book Google Meet"}</DialogTitle>
        </DialogHeader>
        {!setup ? (
          <p className="text-sm">{error || "Loading…"}</p>
        ) : !setup.hosts.length ? (
          <p className="text-sm">
            Google Calendar is not connected yet.{" "}
            <Link to="/meetings?tab=setup" className="underline text-[#024BAB]" onClick={onClose}>
              Open setup
            </Link>
          </p>
        ) : (
          <div className="space-y-3 text-sm">
            {!meeting && setup.hosts.length > 1 && (
              <label className="block">
                Host
                <select className={FIELD} value={host} onChange={(e) => setHost(e.target.value)}>
                  {setup.hosts.map((h: any) => (
                    <option key={h._id} value={h._id}>{h.name}</option>
                  ))}
                </select>
              </label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                Date
                <Input type="date" min={dayKey(new Date())} value={date} onChange={(e) => setDate(e.target.value)} className={FIELD} />
              </label>
              <label className="block">
                Length
                <select className={FIELD} value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                  {[...new Set([15, 30, 45, 60, 90, duration])].sort((a, b) => a - b).map((m) => (
                    <option key={m} value={m}>{m} minutes</option>
                  ))}
                </select>
              </label>
            </div>
            <div>
              <p className="mb-1">Free slots</p>
              {!slots ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : !slots.length ? (
                <p className="text-muted-foreground">No free slots on this day.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {slots.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSlot(s)}
                      className={cn("border-2 border-black px-2 py-1 text-xs", slot === s ? "bg-[#024BAB] text-white" : "bg-white")}
                    >
                      {timeText(s)}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {!meeting && (
              <>
                <label className="block">
                  Title
                  <Input value={title} maxLength={140} onChange={(e) => setTitle(e.target.value)} className={FIELD} />
                </label>
                <label className="block">
                  Notes (visible to the lead in the Google invite)
                  <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="border-2 border-black" />
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 accent-black" checked={sendWhatsApp} onChange={(e) => setSendWhatsApp(e.target.checked)} />
                  Send the link and reminders on WhatsApp
                </label>
              </>
            )}
            {error && <p className="text-red-600">{error}</p>}
            <Button className="w-full" disabled={!slot || saving} onClick={save}>
              {saving ? "Saving…" : meeting ? "Move meeting" : "Book meeting"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
