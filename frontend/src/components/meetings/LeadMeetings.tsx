import { useCallback, useEffect, useState } from "react";
import { Video } from "lucide-react";
import { meetingsAPI } from "@/services/api";
import { Button } from "@/components/ui/button";
import { BookMeetingDialog } from "./BookMeetingDialog";
import { MeetingCard } from "./MeetingCard";

export function LeadMeetings({ lead }: { lead: any }) {
  const [list, setList] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => {
    meetingsAPI.list({ lead: lead._id }).then((r) => setList(r.data)).catch(() => setList([]));
  }, [lead._id]);
  useEffect(load, [load]);

  return (
    <div className="space-y-2 my-3">
      <Button size="sm" variant="outline" className="border-2 border-black gap-1.5" onClick={() => setOpen(true)}>
        <Video className="w-4 h-4" /> Book meeting
      </Button>
      {[...list].reverse().map((m) => (
        <MeetingCard key={m._id} meeting={m} onChange={load} showDate />
      ))}
      {open && <BookMeetingDialog lead={lead} onClose={() => setOpen(false)} onSaved={load} />}
    </div>
  );
}
