import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Linking, Alert, AppState, StyleSheet } from 'react-native';
import { meetingsAPI } from '../services/api';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const GUIDE = [
  ['Connect Google', 'Press Connect Google, choose your work account and tick both calendar permissions. Each team member who hosts meetings does this once.'],
  ['Set your hours', 'Choose working days, hours, meeting length and the gap between meetings, then Save.'],
  ['Set up WhatsApp messages', 'WhatsApp must be connected. The account owner presses Create meeting templates and waits until all three show Approved.'],
  ['Allow notifications', 'Allow notifications for NestLeads on this phone.'],
  ['Test it', 'Create a lead with your own number, book a meeting, and check the WhatsApp message, the link and your Google Calendar.'],
  ['Book real meetings', 'Open a lead, tap Book meeting, pick a slot and book.'],
];
const HELP = [
  ['Google disconnected', 'Tap Connect Google again.'],
  ['Lead did not get the message', 'Check the number and WhatsApp Logs, and that the template is Approved. Then tap Resend WhatsApp.'],
  ['No free slots', 'Check working days and hours, and busy events in Google Calendar.'],
];

export default function MeetingSetup() {
  const [data, setData] = useState<any>(null);
  const [form, setForm] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    meetingsAPI
      .setup()
      .then(r => {
        setData(r.data);
        setForm({ ...r.data.settings, reminders: r.data.settings.reminders.join(', ') });
        setError('');
      })
      .catch(e => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    // Refresh when the user comes back from Google's page in the browser.
    const sub = AppState.addEventListener('change', st => st === 'active' && load());
    return () => sub.remove();
  }, [load]);

  const run = async (fn: () => Promise<any>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) Alert.alert(done);
      load();
    } catch (e: any) {
      Alert.alert('Something went wrong', e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!data || !form) return <Text style={s.text}>{error || 'Loading…'}</Text>;
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  const button = (label: string, onPress: () => void, off?: boolean) => (
    <TouchableOpacity style={[s.btn, (busy || off) && { opacity: 0.4 }]} disabled={busy || off} onPress={onPress}>
      <Text style={s.btnText}>{label}</Text>
    </TouchableOpacity>
  );
  const field = (label: string, k: string, numeric?: boolean) => (
    <View style={{ flex: 1 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        style={s.input}
        value={String(form[k])}
        editable={data.canEdit}
        keyboardType={numeric ? 'number-pad' : 'numbers-and-punctuation'}
        onChangeText={v => set(k, v)}
      />
    </View>
  );

  return (
    <View>
      <View style={s.box}>
        <Text style={s.heading}>Google account</Text>
        {!data.configured ? <Text style={s.error}>Google Calendar keys are not set on the server yet.</Text> : null}
        <Text style={s.text}>{data.connected ? `Connected: ${data.email}` : 'Not connected'}</Text>
        {data.connected
          ? button('Disconnect', () => run(meetingsAPI.disconnect, 'Disconnected'))
          : button('Connect Google', () => run(async () => Linking.openURL((await meetingsAPI.connectUrl()).data.authUrl)), !data.configured)}
      </View>

      <View style={s.box}>
        <Text style={s.heading}>Working hours{data.canEdit ? '' : ' (admins can change)'}</Text>
        <View style={s.days}>
          {DAYS.map((d, i) => {
            const on = form.days.includes(i);
            return (
              <TouchableOpacity
                key={d}
                disabled={!data.canEdit}
                style={[s.day, on && { backgroundColor: '#024BAB' }]}
                onPress={() => set('days', on ? form.days.filter((x: number) => x !== i) : [...form.days, i])}>
                <Text style={[s.dayText, on && { color: '#fff' }]}>{d}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={s.row}>{field('From (HH:MM)', 'start')}{field('To (HH:MM)', 'end')}</View>
        <View style={s.row}>{field('Length (min)', 'duration', true)}{field('Gap (min)', 'gap', true)}</View>
        <View style={s.row}>{field('Reminders, minutes before', 'reminders')}</View>
        <Text style={s.hint}>1440 = one day. Times are in {form.timeZone}.</Text>
        {data.canEdit
          ? button('Save', () =>
              run(() => meetingsAPI.saveSettings({ ...form, reminders: String(form.reminders).split(',').map(x => Number(x.trim())) }), 'Saved'),
            )
          : null}
      </View>

      <View style={s.box}>
        <Text style={s.heading}>WhatsApp templates</Text>
        {data.templates.map((t: any) => (
          <Text key={t.name} style={s.text}>{t.label}: {t.status}</Text>
        ))}
        {data.templates.some((t: any) => t.missingButtons) ? (
          <Text style={s.error}>The confirmation template has no Accept / Decline buttons. Add them as shown in the guide, then sync templates.</Text>
        ) : null}
        {button('Create meeting templates', () => run(meetingsAPI.createTemplates, 'Submitted to Meta'))}
      </View>

      <View style={s.box}>
        <Text style={s.heading}>Setup guide</Text>
        <Text style={s.hint}>You need a Google account with Google Calendar, and WhatsApp connected in NestLeads.</Text>
        {GUIDE.map(([h, t], i) => (
          <Text key={h} style={s.guide}><Text style={s.bold}>{i + 1}. {h}. </Text>{t}</Text>
        ))}
        <Text style={[s.heading, { marginTop: 10 }]}>How the templates must look</Text>
        <Text style={s.guide}>
          Create meeting templates does this for you. To add them by hand in WhatsApp Manager: Category Utility, Language English (en), use the exact
          name, body and buttons below, give the sample values, submit, then sync templates in NestLeads.
        </Text>
        {data.templates.map((t: any) => (
          <View key={t.name} style={s.tpl}>
            <Text selectable style={[s.guide, s.bold]}>{t.name}</Text>
            <Text selectable style={s.guide}>{t.body}</Text>
            <Text style={s.hint}>Buttons: {t.buttons.length ? `Quick reply "${t.buttons.join('" and "')}"` : 'none'}</Text>
            <Text style={s.hint}>Samples: {t.samples.map((v: string, i: number) => `{{${i + 1}}} = ${v}`).join(', ')}</Text>
          </View>
        ))}
        <Text style={[s.heading, { marginTop: 10 }]}>If something goes wrong</Text>
        {HELP.map(([h, t]) => (
          <Text key={h} style={s.guide}><Text style={s.bold}>{h}: </Text>{t}</Text>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderWidth: 2, borderColor: '#000', backgroundColor: '#fff', padding: 12, marginBottom: 12, gap: 6 },
  heading: { fontSize: 15, fontWeight: '700', color: '#000' },
  text: { fontSize: 13, color: '#000' },
  hint: { fontSize: 12, color: '#64748B' },
  error: { fontSize: 13, color: '#DC2626' },
  label: { fontSize: 11, fontWeight: '700', color: '#000', marginBottom: 3 },
  input: { borderWidth: 2, borderColor: '#000', padding: 8, color: '#000' },
  row: { flexDirection: 'row', gap: 8 },
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  day: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 8, paddingVertical: 5 },
  dayText: { fontSize: 12, fontWeight: '600', color: '#000' },
  btn: { borderWidth: 2, borderColor: '#000', backgroundColor: '#024BAB', padding: 10, alignItems: 'center', marginTop: 4 },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  guide: { fontSize: 13, color: '#000', lineHeight: 19 },
  bold: { fontWeight: '700' },
  tpl: { borderWidth: 1, borderColor: '#000', padding: 8, gap: 4 },
});
