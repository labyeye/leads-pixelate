import { useCallback, useEffect, useState } from "react";
import { meetingsAPI } from "@/services/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/use-toast";
import { ContentSkeleton } from "@/components/ui/content-skeleton";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const BOX = "border-2 border-black bg-white p-4 space-y-3";

const GUIDE = [
  ["Connect Google", "Press Connect Google below, choose your work account and tick both calendar permissions. Each team member who hosts meetings does this once."],
  ["Set your hours", "Choose working days, hours, meeting length and the gap between meetings, then Save."],
  ["Set up WhatsApp messages", "WhatsApp must be connected. The account owner presses Create meeting templates and waits until all three show Approved (use Sync templates on the WhatsApp Setup page)."],
  ["Allow notifications", "Allow notifications on your phone app."],
  ["Test it", "Create a lead with your own number, book a meeting, and check the WhatsApp message, the link and your Google Calendar."],
  ["Book real meetings", "Open a lead → Book meeting → pick a slot → Book."],
];
const HELP = [
  ["Google disconnected", "Press Connect Google again."],
  ["Lead did not get the message", "Check the number and WhatsApp Logs, and that the template is Approved. Then use Resend WhatsApp."],
  ["No free slots", "Check working days and hours, and busy events in Google Calendar."],
];

export function MeetingSetup() {
  const { toast } = useToast();
  const [data, setData] = useState<any>(null);
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    meetingsAPI
      .setup()
      .then((r) => {
        setData(r.data);
        setForm(r.data.settings);
      })
      .catch((e) => toast({ title: "Couldn't load setup", description: e.message, variant: "destructive" }));
  }, [toast]);
  useEffect(() => {
    load();
    const error = new URLSearchParams(window.location.search).get("google_error");
    if (error) toast({ title: "Google not connected", description: error, variant: "destructive" });
  }, [load, toast]);

  const run = async (fn: () => Promise<any>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast({ title: done });
      load();
    } catch (e: any) {
      toast({ title: "Something went wrong", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  if (!data || !form) return <ContentSkeleton rows={3} />;
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });

  return (
    <div className="grid lg:grid-cols-2 gap-4 items-start">
      <div className="space-y-4">
        <div className={BOX}>
          <p className="font-medium">Google account</p>
          {!data.configured && <p className="text-sm text-red-600">Google Calendar keys are not set on the server yet.</p>}
          <p className="text-sm">{data.connected ? `Connected: ${data.email}` : "Not connected"}</p>
          {data.connected ? (
            <Button variant="outline" disabled={busy} onClick={() => run(meetingsAPI.disconnect, "Disconnected")}>Disconnect</Button>
          ) : (
            <Button
              disabled={busy || !data.configured}
              onClick={() => run(async () => { window.location.href = (await meetingsAPI.connectUrl()).data.authUrl; })}
            >
              Connect Google
            </Button>
          )}
        </div>

        <div className={BOX}>
          <p className="font-medium">Working hours {!data.canEdit && <span className="text-xs text-muted-foreground">(admins can change)</span>}</p>
          <fieldset disabled={!data.canEdit} className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-3">
              {DAYS.map((d, i) => (
                <label key={d} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    className="accent-black"
                    checked={form.days.includes(i)}
                    onChange={() => set("days", form.days.includes(i) ? form.days.filter((x: number) => x !== i) : [...form.days, i])}
                  />
                  {d}
                </label>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label>From<Input type="time" value={form.start} onChange={(e) => set("start", e.target.value)} /></label>
              <label>To<Input type="time" value={form.end} onChange={(e) => set("end", e.target.value)} /></label>
              <label>Meeting length (min)<Input type="number" min={15} max={240} value={form.duration} onChange={(e) => set("duration", e.target.value)} /></label>
              <label>Gap between (min)<Input type="number" min={0} max={120} value={form.gap} onChange={(e) => set("gap", e.target.value)} /></label>
            </div>
            <label className="block">
              Reminders, minutes before (comma separated; 1440 = one day)
              <Input
                value={Array.isArray(form.reminders) ? form.reminders.join(", ") : form.reminders}
                onChange={(e) => set("reminders", e.target.value)}
              />
            </label>
            <p className="text-xs text-muted-foreground">Times are in {form.timeZone}.</p>
            {data.canEdit && (
              <Button
                disabled={busy}
                onClick={() =>
                  run(
                    () => meetingsAPI.saveSettings({ ...form, reminders: String(form.reminders).split(",").map((x) => Number(x.trim())) }),
                    "Saved",
                  )
                }
              >
                Save
              </Button>
            )}
          </fieldset>
        </div>

        <div className={BOX}>
          <p className="font-medium">WhatsApp templates</p>
          {data.templates.map((t: any) => (
            <p key={t.name} className="text-sm flex justify-between gap-2">
              <span>{t.label}</span>
              <span className={t.status === "APPROVED" ? "text-green-700" : "text-muted-foreground"}>{t.status}</span>
            </p>
          ))}
          {data.templates.some((t: any) => t.missingButtons) && (
            <p className="text-sm text-red-600">The confirmation template has no Accept / Decline buttons. Add them as shown in the guide, then sync templates.</p>
          )}
          <Button variant="outline" disabled={busy} onClick={() => run(meetingsAPI.createTemplates, "Submitted to Meta")}>
            Create meeting templates
          </Button>
        </div>
      </div>

      <div className={BOX}>
        <p className="font-medium">Setup guide</p>
        <p className="text-sm text-muted-foreground">You need a Google account with Google Calendar, and WhatsApp connected in NestLeads.</p>
        <ol className="list-decimal pl-5 text-sm space-y-2">
          {GUIDE.map(([h, t]) => (
            <li key={h}><b>{h}.</b> {t}</li>
          ))}
        </ol>
        <p className="font-medium pt-2">How the templates must look</p>
        <p className="text-sm">
          Create meeting templates does this for you. To add them by hand in WhatsApp Manager: Category <b>Utility</b>, Language <b>English (en)</b>,
          use the exact name, body and buttons below, give the sample values, submit, then press Sync templates in NestLeads.
        </p>
        {data.templates.map((t: any) => (
          <div key={t.name} className="border border-black p-2 text-sm space-y-1">
            <p>Name: <b className="select-all">{t.name}</b></p>
            <p className="bg-muted p-2 select-all">{t.body}</p>
            <p>Buttons: {t.buttons.length ? `Quick reply "${t.buttons.join('" and "')}"` : "none"}</p>
            <p className="text-xs text-muted-foreground">Samples: {t.samples.map((v: string, i: number) => `{{${i + 1}}} = ${v}`).join(", ")}</p>
            <button
              type="button"
              className="border-2 border-black px-2 py-0.5 text-xs"
              onClick={() => { navigator.clipboard.writeText(t.body); toast({ title: "Body copied" }); }}
            >
              Copy body
            </button>
          </div>
        ))}

        <p className="font-medium pt-2">If something goes wrong</p>
        {HELP.map(([h, t]) => (
          <p key={h} className="text-sm"><b>{h}:</b> {t}</p>
        ))}
      </div>
    </div>
  );
}
