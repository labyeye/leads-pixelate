import { useState } from "react";
import { leadsAPI } from "@/services/api";
import { useToast } from "@/components/ui/use-toast";
import { ALL_STATUSES, getLostReasons, getStatusLabel } from "./statusConstants";

const FIELD = "border-2 border-black bg-white px-2 py-1 text-xs h-8";
const tomorrow = () => {
  const d = new Date(Date.now() + 864e5);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T11:00`;
};

// Shown while leads are ticked: move them all to a stage, or give them to one person.
export function BulkLeadBar({ ids, users, onDone, onClear }: { ids: string[]; users: any[]; onDone: () => void; onClear: () => void }) {
  const { toast } = useToast();
  const [status, setStatus] = useState("");
  const [remarks, setRemarks] = useState("");
  const [date, setDate] = useState(tomorrow);
  const [reason, setReason] = useState("");
  const [owner, setOwner] = useState("");
  const [busy, setBusy] = useState(false);
  const drop = status === "DROP";

  const run = async (fn: () => Promise<{ title: string; description?: string }>) => {
    setBusy(true);
    try {
      toast(await fn());
      onDone();
    } catch (e: any) {
      toast({ title: "Couldn't update leads", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  const move = () =>
    run(async () => {
      const when = new Date(date);
      const r = await leadsAPI.bulkUpdateStatus(ids, status, remarks.trim(), {
        ...(drop ? { lostReason: reason } : {}),
        ...(status === "VISIT SCHEDULED" ? { visitScheduledDate: when } : {}),
        ...(status === "VISITED" ? { visitActualDate: when } : drop ? {} : { followUpDate: when }),
      });
      return {
        title: `${r.updatedCount} lead(s) moved to ${getStatusLabel(status)}`,
        description: r.skipped.length ? `${r.skipped.length} skipped: ${r.skipped[0].reason}` : undefined,
      };
    });
  const assign = () =>
    run(async () => {
      const r = await leadsAPI.bulkAssign(ids, owner);
      return { title: `${r.updatedCount} lead(s) assigned` };
    });

  return (
    <div className="flex flex-wrap items-center gap-2 border-2 border-black bg-[#FFDE00] p-2 text-xs">
      <b>{ids.length} selected</b>
      <select className={FIELD} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="New status">
        <option value="">Change status to…</option>
        {ALL_STATUSES.filter((s) => s !== "WON").map((s) => (
          <option key={s} value={s}>{getStatusLabel(s)}</option>
        ))}
      </select>
      {status && (
        <>
          {drop ? (
            <select className={FIELD} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Drop reason">
              <option value="">Why?</option>
              {getLostReasons().map((r) => <option key={r}>{r}</option>)}
            </select>
          ) : (
            <input type="datetime-local" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
          )}
          <input className={FIELD} placeholder="Remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          <button className={`${FIELD} !bg-[#024BAB] text-white disabled:opacity-50`} disabled={busy || (drop ? !reason : !date)} onClick={move}>
            Update
          </button>
        </>
      )}
      {users.length > 0 && (
        <>
          <select className={FIELD} value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Assign to">
            <option value="">Assign to…</option>
            {users.map((u) => <option key={u._id} value={u._id}>{u.name}</option>)}
          </select>
          {owner && <button className={`${FIELD} !bg-[#024BAB] text-white disabled:opacity-50`} disabled={busy} onClick={assign}>Assign</button>}
        </>
      )}
      <button className="underline ml-auto" onClick={onClear}>Clear</button>
    </div>
  );
}
