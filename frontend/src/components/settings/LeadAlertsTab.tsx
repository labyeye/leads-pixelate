const FIELD = "border-2 border-black bg-white px-2 py-1 text-sm w-28";

// Settings → Lead Alerts. Same defaults as backend/services/leadAlertService.js.
export function LeadAlertsTab({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const v = {
    enabled: true, firstContactMinutes: 30, escalateMinutes: 60, autoReassign: false,
    missedFollowUp: true, start: "09:00", end: "19:00", ...(value || {}),
  };
  const set = (k: string, x: any) => onChange({ ...v, [k]: x });
  const check = (k: string, title: string, hint: string) => (
    <label className="flex items-start gap-3 border-2 border-black bg-white p-3 cursor-pointer">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-black" checked={v[k as keyof typeof v] as boolean} onChange={(e) => set(k, e.target.checked)} />
      <span>
        <span className="block text-sm font-medium text-black">{title}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
  return (
    <div className="space-y-3">
      {check("enabled", "Lead alerts", "Tell people about new leads nobody has called, and follow-ups that were missed.")}
      {v.enabled && (
        <>
          <div className="border-2 border-black bg-white p-3 grid sm:grid-cols-2 gap-3 text-sm">
            <label>Remind the salesperson after (minutes)<br />
              <input type="number" min={5} max={1440} className={FIELD} value={v.firstContactMinutes} onChange={(e) => set("firstContactMinutes", e.target.value)} />
            </label>
            <label>Then tell admins after (minutes more)<br />
              <input type="number" min={5} max={1440} className={FIELD} value={v.escalateMinutes} onChange={(e) => set("escalateMinutes", e.target.value)} />
            </label>
            <label>Send alerts from<br />
              <input type="time" className={FIELD} value={v.start} onChange={(e) => set("start", e.target.value)} />
            </label>
            <label>until (India time)<br />
              <input type="time" className={FIELD} value={v.end} onChange={(e) => set("end", e.target.value)} />
            </label>
          </div>
          {check("autoReassign", "Give the lead to someone else", "When admins are told, also move the lead to another sales executive.")}
          {check("missedFollowUp", "Missed follow-ups", "Tell the salesperson an hour after a follow-up is missed, and send admins the total once a day.")}
        </>
      )}
      <p className="text-xs text-muted-foreground">Press Save to apply.</p>
    </div>
  );
}
