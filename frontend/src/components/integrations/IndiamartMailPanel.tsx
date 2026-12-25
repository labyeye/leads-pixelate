import { useCallback, useEffect, useState } from "react";
import { emailAPI, indiamartAPI } from "@/services/api";
import { useToast } from "@/components/ui/use-toast";

const STATUS: Record<string, string> = {
  lead: "Lead added",
  repeat: "Added to existing lead",
  unread: "Could not read: add by hand",
};
const BTN = "border-2 border-black bg-white px-3 py-1.5 text-xs font-medium disabled:opacity-50";

// IndiaMART leads from the enquiry mails in the admin's Gmail; works without an IndiaMART API key.
export function IndiamartMailPanel({ onChange }: { onChange: () => void }) {
  const { toast } = useToast();
  const [data, setData] = useState<any>(null);
  const [days, setDays] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    indiamartAPI.getMail().then((r) => setData(r.data)).catch(() => {});
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    const error = new URLSearchParams(window.location.search).get("gmail_error");
    if (error) toast({ title: "Gmail not connected", description: error.replace(/_/g, " "), variant: "destructive" });
  }, [toast]);

  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e: any) {
      toast({ title: "Something went wrong", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
      load();
    }
  };
  const toggle = (enabled: boolean) =>
    run(async () => {
      await indiamartAPI.setMail({ enabled, days });
      toast({ title: enabled ? "IndiaMART mails will now become leads" : "Mail import turned off" });
      onChange();
    });

  if (!data) return null;
  return (
    <div className="mt-3 border-2 border-black p-3 space-y-2 text-xs">
      <p className="text-sm font-medium">Leads from Gmail (no API key needed)</p>
      {!data.configured && <p className="text-red-600">Gmail keys are not set on the server yet.</p>}

      {data.enabled ? (
        <>
          <p>
            On, reading <b>{data.mailbox || "a disconnected Gmail"}</b> every 5 minutes.
            {data.lastRun && ` Last checked ${new Date(data.lastRun).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.`}
          </p>
          {data.lastError && <p className="text-red-600">{data.lastError}</p>}
        </>
      ) : (
        <p className="text-muted-foreground">
          Connect the Gmail that receives IndiaMART enquiry mails. Each enquiry becomes a lead with source IndiaMART.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(!data.gmailConnected || (data.enabled && data.lastError)) && (
          <button
            className={BTN}
            disabled={busy || !data.configured}
            onClick={() => run(async () => { window.location.href = (await emailAPI.getAuthUrl("integrations")).data.authUrl; })}
          >
            {data.gmailConnected ? "Reconnect Gmail" : "Connect Gmail"}
          </button>
        )}
        {data.enabled ? (
          <>
            <button
              className={BTN}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const r = (await indiamartAPI.runMail()).data;
                  toast({ title: `${r.lead} new lead(s)`, description: r.unread ? `${r.unread} mail(s) could not be read` : undefined });
                })
              }
            >
              {busy ? "Checking…" : "Check now"}
            </button>
            <button className={BTN} disabled={busy} onClick={() => toggle(false)}>Turn off</button>
          </>
        ) : (
          data.gmailConnected && (
            <>
              <select className="border-2 border-black px-2 py-1.5" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                <option value={0}>Only new mails</option>
                <option value={3}>Also last 3 days</option>
                <option value={7}>Also last 7 days</option>
                <option value={30}>Also last 30 days</option>
              </select>
              <button className={`${BTN} !bg-[#024BAB] text-white`} disabled={busy} onClick={() => toggle(true)}>
                Turn on for {data.gmailAddress}
              </button>
            </>
          )
        )}
      </div>
      {!data.enabled && days > 0 && (
        <p className="text-orange-700">Older buyers will also get your automatic welcome messages, if you have those on.</p>
      )}

      {data.recent.length > 0 && (
        <div className="border-t border-black/20 pt-2 space-y-1 max-h-48 overflow-y-auto">
          {data.recent.map((m: any) => (
            <p key={m._id} className={m.status === "unread" ? "text-red-600" : ""}>
              {new Date(m.receivedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} · {m.lead?.name || m.subject} ·{" "}
              {STATUS[m.status]}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
