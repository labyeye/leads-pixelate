import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, Alert, AppState, Linking, StyleSheet } from 'react-native';
import { emailAPI, indiamartAPI } from '../services/api';

const STATUS: Record<string, string> = {
  lead: 'Lead added',
  repeat: 'Added to existing lead',
  unread: 'Could not read: add by hand',
};
const RANGES: [number, string][] = [[0, 'Only new'], [3, '+ 3 days'], [7, '+ 7 days'], [30, '+ 30 days']];

/** IndiaMART leads from the enquiry mails in the admin's Gmail; works without an IndiaMART API key. */
export default function IndiamartMail({ onChange }: { onChange: () => void }) {
  const [data, setData] = useState<any>(null);
  const [days, setDays] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    indiamartAPI.getMail().then(r => setData(r.data)).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    // Refresh when the user comes back from Google's page in the browser.
    const sub = AppState.addEventListener('change', st => st === 'active' && load());
    return () => sub.remove();
  }, [load]);

  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e: any) {
      Alert.alert('Something went wrong', e.message);
    } finally {
      setBusy(false);
      load();
    }
  };
  const toggle = (enabled: boolean) =>
    run(async () => {
      await indiamartAPI.setMail({ enabled, days });
      onChange();
    });
  const btn = (label: string, onPress: () => void, primary?: boolean, off?: boolean) => (
    <TouchableOpacity style={[s.btn, primary && s.primary, (busy || off) && { opacity: 0.5 }]} disabled={busy || off} onPress={onPress}>
      <Text style={[s.btnText, primary && { color: '#fff' }]}>{label}</Text>
    </TouchableOpacity>
  );

  if (!data) return null;
  return (
    <View style={s.box}>
      <Text style={s.title}>IndiaMART leads from Gmail</Text>
      {!data.configured ? <Text style={s.error}>Gmail keys are not set on the server yet.</Text> : null}
      <Text style={s.text}>
        {data.enabled
          ? `On, reading ${data.mailbox || 'a disconnected Gmail'} every 5 minutes.`
          : 'No API key needed. Connect the Gmail that receives IndiaMART enquiry mails and each enquiry becomes a lead.'}
      </Text>
      {data.enabled && data.lastRun ? (
        <Text style={s.hint}>Last checked {new Date(data.lastRun).toLocaleString('en-IN')}</Text>
      ) : null}
      {data.enabled && data.lastError ? <Text style={s.error}>{data.lastError}</Text> : null}
      {!data.enabled && data.gmailConnected ? (
        <View style={s.row}>
          {RANGES.map(([n, label]) => (
            <TouchableOpacity key={n} style={[s.btn, days === n && s.primary]} onPress={() => setDays(n)}>
              <Text style={[s.btnText, days === n && { color: '#fff' }]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
      {!data.enabled && days > 0 ? (
        <Text style={s.hint}>Older buyers will also get your automatic welcome messages, if you have those on.</Text>
      ) : null}
      <View style={s.row}>
        {!data.gmailConnected || (data.enabled && data.lastError)
          ? btn(
              data.gmailConnected ? 'Reconnect Gmail' : 'Connect Gmail',
              () => run(async () => Linking.openURL((await emailAPI.getAuthUrl()).data.authUrl)),
              true,
              !data.configured,
            )
          : null}
        {data.enabled ? (
          <>
            {btn(busy ? 'Checking…' : 'Check now', () =>
              run(async () => {
                const r = (await indiamartAPI.runMail()).data;
                Alert.alert(`${r.lead} new lead(s)`, r.unread ? `${r.unread} mail(s) could not be read` : undefined);
              }),
            )}
            {btn('Turn off', () => toggle(false))}
          </>
        ) : data.gmailConnected ? (
          btn(`Turn on for ${data.gmailAddress}`, () => toggle(true), true)
        ) : null}
      </View>
      {data.recent.slice(0, 5).map((m: any) => (
        <Text key={m._id} style={m.status === 'unread' ? s.error : s.hint} numberOfLines={1}>
          {m.lead?.name || m.subject} · {STATUS[m.status]}
        </Text>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderWidth: 2, borderColor: '#000', backgroundColor: '#fff', padding: 12, marginBottom: 12, gap: 8 },
  title: { fontSize: 14, fontWeight: '700', color: '#000' },
  text: { fontSize: 13, color: '#000' },
  hint: { fontSize: 12, color: '#64748b' },
  error: { fontSize: 12, color: '#dc2626' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  btn: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 10, paddingVertical: 7 },
  primary: { backgroundColor: '#024BAB' },
  btnText: { fontSize: 12, fontWeight: '600', color: '#000' },
});
