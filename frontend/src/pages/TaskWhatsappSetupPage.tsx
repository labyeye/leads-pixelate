import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, ExternalLink, Loader2, Send, XCircle } from "lucide-react";
import { AppLayout } from "@/components/layout/AppLayout";
import { WhatsAppNavIcon } from "@/components/icons/WhatsAppIcon";
import { useNotify } from "@/components/ui/Notification";
import { usePermission } from "@/hooks/usePermission";
import { tasksAPI } from "@/services/api";
import { Label, Pick } from "@/components/tasks/taskUi";
import { TemplatePicker, useTaskLibrary } from "@/components/tasks/TemplatePicker";
import { ContentSkeleton } from "@/components/ui/content-skeleton";

export default function TaskWhatsappSetupPage() {
  const notify = useNotify();
  const { can } = usePermission();
  const lib = useTaskLibrary();
  const [info, setInfo] = useState<{ connected: boolean; numbers: { label: string; phoneNumber: string }[] } | null>(null);
  const [phone, setPhone] = useState("");
  const [tpl, setTpl] = useState("none");
  const [busy, setBusy] = useState(false);

  useEffect(() => { tasksAPI.getWhatsappInfo().then((r) => setInfo(r.data)).catch((e) => notify.error("Could not load", e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const test = async () => {
    setBusy(true);
    try {
      notify.success("Sent", (await tasksAPI.testWhatsapp(phone, tpl === "none" ? undefined : tpl)).message);
    } catch (e: any) {
      notify.error("Test failed", e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppLayout title="Task WhatsApp">
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
        <div className="xl:col-span-3 space-y-5">
          <div className="border-2 border-black bg-white nb-rise">
            <div className="border-b-2 border-black bg-[#25D366] px-5 py-3 flex items-center gap-2 text-white">
              <WhatsAppNavIcon className="w-4 h-4" />
              <h2 className="text-sm font-medium uppercase tracking-wider flex-1">WhatsApp connection</h2>
            </div>
            <div className="p-5 space-y-3">
              {!info ? (
                <ContentSkeleton rows={3} />
              ) : info.connected ? (
                <>
                  <p className="flex items-center gap-2 text-sm font-medium text-[#16a34a]"><CheckCircle2 className="w-4 h-4" /> Connected. Task alerts use your WhatsApp Business account.</p>
                  {info.numbers.map((n) => <p key={n.phoneNumber} className="text-xs text-black/60">Sending from {n.label || "number"} {n.phoneNumber}</p>)}
                </>
              ) : (
                <>
                  <p className="flex items-center gap-2 text-sm font-medium text-red-600"><XCircle className="w-4 h-4" /> WhatsApp is not connected yet.</p>
                  <Link to="/whatsapp/setup" className="border-2 border-black bg-[#25D366] text-white px-4 py-2 text-sm font-medium inline-flex items-center gap-1.5 hover:-translate-y-0.5 transition-transform">Connect WhatsApp <ExternalLink className="w-3.5 h-3.5" /></Link>
                </>
              )}
              <div className="text-xs text-black/60 border-2 border-dashed border-black/40 p-3 bg-[#FFDE00]/10 space-y-1">
                <p><b>Approved template</b> messages reach anyone, any time. Create and submit them in WhatsApp &gt; Setup &gt; Templates, then choose one in a task's alert.</p>
                <p><b>Plain messages</b> are only delivered if that person messaged you in the last 24 hours (WhatsApp's rule).</p>
              </div>
            </div>
          </div>

          {info?.connected && can("Settings", "update") && (
            <div className="border-2 border-black bg-white nb-rise">
              <div className="border-b-2 border-black bg-[#FFDE00] px-5 py-3"><h2 className="text-sm font-medium uppercase tracking-wider">Send a test</h2></div>
              <div className="p-5 space-y-3">
                <div className="space-y-1">
                  <Label>Phone number</Label>
                  <input value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d+ ]/g, ""))} placeholder="10-digit mobile" inputMode="tel" className="border-2 w-full px-3 py-2 text-sm" />
                </div>
                <Pick label="Send as" value={tpl} onChange={setTpl} options={[{ value: "none", label: "Plain message" }, ...(lib?.waTemplates || []).map((t) => ({ value: t._id, label: `Approved template: ${t.displayName}` }))]} />
                <button onClick={test} disabled={busy || phone.replace(/\D/g, "").length < 10} className="border-2 bg-[#25D366] text-white px-4 py-2 text-sm font-medium flex items-center gap-2 disabled:opacity-50">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send test</button>
              </div>
            </div>
          )}
        </div>

        <div className="xl:col-span-2 border-2 border-black bg-white nb-rise">
          <div className="border-b-2 border-black bg-[#FFDE00] px-5 py-3"><h2 className="text-sm font-medium uppercase tracking-wider">WhatsApp template library</h2></div>
          <div className="p-4 max-h-[70vh] overflow-y-auto">
            <p className="text-xs text-black/60 mb-3">Premade messages. Pick one in a task's Alerts tab &gt; WhatsApp.</p>
            <TemplatePicker channel="whatsapp" onPick={() => notify.info("Open a task", "Choose templates from a task's Alerts tab.")} />
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
