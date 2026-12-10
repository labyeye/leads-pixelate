import { useEffect, useState } from "react";
import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Mail, Plug, Send, Unplug } from "lucide-react";
import { AppLayout } from "@/components/layout/AppLayout";
import { useNotify } from "@/components/ui/Notification";
import { usePermission } from "@/hooks/usePermission";
import { cn } from "@/lib/utils";
import { tasksAPI, type TaskEmailSettings } from "@/services/api";
import { Field, Label } from "@/components/tasks/taskUi";
import { TemplatePicker } from "@/components/tasks/TemplatePicker";
import { EMAIL_PROVIDERS } from "@/components/tasks/taskMeta";

export default function TaskEmailSetupPage() {
  const notify = useNotify();
  const { can } = usePermission();
  const canEdit = can("Settings", "update");
  const [cfg, setCfg] = useState<TaskEmailSettings | null>(null);
  const [f, setF] = useState({ provider: "gmail", user: "", pass: "", fromName: "", host: "", port: 587, secure: false });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState("");
  const [testTo, setTestTo] = useState("");

  const apply = (c: TaskEmailSettings) => {
    setCfg(c);
    setF((x) => ({ ...x, provider: c.provider || "gmail", user: c.user, fromName: c.fromName, host: c.host, port: c.port, secure: c.secure, pass: "" }));
  };
  useEffect(() => { tasksAPI.getEmailSettings().then((r) => apply(r.data)).catch((e) => notify.error("Could not load", e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const prov = EMAIL_PROVIDERS.find((p) => p.key === f.provider) || EMAIL_PROVIDERS[0];
  const connected = !!(cfg?.enabled && cfg.verifiedAt);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("save");
    try {
      const r = await tasksAPI.saveEmailSettings(f);
      apply(r.data);
      notify.success("Email connected", `Alerts will be sent from ${f.user}`);
    } catch (err: any) {
      notify.error("Could not connect", err.message);
      tasksAPI.getEmailSettings().then((r) => apply(r.data)).catch(() => {});
    } finally {
      setBusy("");
    }
  };
  const test = async () => {
    setBusy("test");
    try {
      notify.success("Test sent", (await tasksAPI.testEmail(testTo || undefined)).message);
    } catch (err: any) {
      notify.error("Test failed", err.message);
    } finally {
      setBusy("");
    }
  };
  const disconnect = async () => {
    if (!window.confirm("Disconnect email? Email alerts will stop until you reconnect.")) return;
    setBusy("off");
    try {
      await tasksAPI.disconnectEmail();
      apply((await tasksAPI.getEmailSettings()).data);
      notify.success("Email disconnected");
    } finally {
      setBusy("");
    }
  };

  return (
    <AppLayout title="Task Email">
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
        <form onSubmit={save} className="xl:col-span-3 border-2 border-black bg-white nb-rise">
          <div className="border-b-2 border-black bg-[#024BAB] px-5 py-3 flex items-center gap-2 text-white">
            <Mail className="w-4 h-4" />
            <h2 className="text-sm font-medium uppercase tracking-wider flex-1">Sender mailbox</h2>
            <span className={cn("text-[10px] font-medium uppercase tracking-widest border-2 border-white px-2 py-0.5 flex items-center gap-1", connected ? "bg-[#16a34a]" : "bg-black/30")}>
              {connected ? <><CheckCircle2 className="w-3 h-3" /> Connected</> : "Not connected"}
            </span>
          </div>
          <div className="p-5 space-y-4">
            <p className="text-sm text-black/70">Task alerts are sent from your own email address using an <b>app password</b> (not your normal password). Your password is stored encrypted and never shown again.</p>

            <div>
              <Label>Email provider</Label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {EMAIL_PROVIDERS.map((p) => (
                  <button key={p.key} type="button" disabled={!canEdit} onClick={() => setF({ ...f, provider: p.key, host: p.host, port: p.port, secure: p.port === 465 })} className={cn("border-2 border-black px-2 py-2 text-xs font-medium text-left transition-all", f.provider === p.key ? "bg-[#FFDE00] shadow-[3px_3px_0_#000] -translate-y-0.5" : "bg-white hover:bg-[#024BAB]/10")}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-2 border-dashed border-black/40 p-3 text-xs bg-[#FFDE00]/10 flex gap-2"><KeyRound className="w-4 h-4 shrink-0 mt-0.5" /><span><b>How to get an app password:</b> {prov.help}. Turn on 2-step verification first if asked. Spaces in the password are fine.</span></div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Email address *" type="email" value={f.user} onChange={(e: any) => setF({ ...f, user: e.target.value })} placeholder="you@company.com" required disabled={!canEdit} />
              <div className="space-y-1">
                <Label>App password {cfg?.configured ? "(leave blank to keep)" : "*"}</Label>
                <div className="relative">
                  <input type={show ? "text" : "password"} value={f.pass} onChange={(e) => setF({ ...f, pass: e.target.value })} placeholder={cfg?.configured ? "••••••••••••••••" : "xxxx xxxx xxxx xxxx"} autoComplete="new-password" disabled={!canEdit} className="border-2 w-full px-3 py-2 pr-10 text-sm bg-white" />
                  <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-2 top-1/2 -translate-y-1/2">{show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
                </div>
              </div>
              <Field label="Sender name" value={f.fromName} onChange={(e: any) => setF({ ...f, fromName: e.target.value })} placeholder="Your Company" maxLength={80} disabled={!canEdit} className="sm:col-span-2" />
            </div>

            {f.provider === "custom" && (
              <div className="grid grid-cols-3 gap-3 nb-rise">
                <Field label="SMTP server" value={f.host} onChange={(e: any) => setF({ ...f, host: e.target.value })} placeholder="smtp.example.com" className="col-span-2" />
                <Field label="Port" type="number" value={f.port} onChange={(e: any) => setF({ ...f, port: Number(e.target.value), secure: Number(e.target.value) === 465 })} />
              </div>
            )}

            {cfg?.lastError && !connected && <p className="text-xs text-red-600 border-2 border-red-300 bg-red-50 p-2">Last attempt failed: {cfg.lastError}</p>}

            {canEdit ? (
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="submit" disabled={busy !== ""} className="border-2 bg-[#024BAB] text-white px-5 py-2 text-sm font-medium flex items-center gap-2 disabled:opacity-50">
                  {busy === "save" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />} {connected ? "Update & verify" : "Connect & verify"}
                </button>
                {connected && (
                  <button type="button" onClick={disconnect} disabled={busy !== ""} className="border-2 border-black bg-white text-red-600 px-4 py-2 text-sm font-medium flex items-center gap-2 hover:bg-red-500 hover:text-white"><Unplug className="w-4 h-4" /> Disconnect</button>
                )}
              </div>
            ) : (
              <p className="text-xs text-black/50">Only people with Settings access can change this.</p>
            )}

            {connected && canEdit && (
              <div className="border-t-2 border-black pt-4 nb-rise">
                <Label>Send a test email</Label>
                <div className="flex gap-2">
                  <input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="Send to (blank = your own email)" className="border-2 flex-1 px-3 py-2 text-sm" />
                  <button type="button" onClick={test} disabled={busy !== ""} className="border-2 border-black bg-[#FFDE00] px-4 text-sm font-medium flex items-center gap-1.5 disabled:opacity-50">{busy === "test" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Test</button>
                </div>
              </div>
            )}
          </div>
        </form>

        <div className="xl:col-span-2 border-2 border-black bg-white nb-rise">
          <div className="border-b-2 border-black bg-[#FFDE00] px-5 py-3"><h2 className="text-sm font-medium uppercase tracking-wider">Email template library</h2></div>
          <div className="p-4 max-h-[70vh] overflow-y-auto">
            <p className="text-xs text-black/60 mb-3">Premade templates. Pick one while creating an alert inside a task (Alerts tab &gt; Email) and edit the wording if you like.</p>
            <TemplatePicker channel="email" onPick={() => notify.info("Open a task", "Choose templates from a task's Alerts tab.")} />
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
