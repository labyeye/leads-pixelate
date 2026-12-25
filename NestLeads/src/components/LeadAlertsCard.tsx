import React from 'react';
import { StyleSheet, Switch, Text, TextInput, View } from 'react-native';

export const LEAD_ALERT_DEFAULTS = {
  enabled: true, firstContactMinutes: 30, escalateMinutes: 60, autoReassign: false,
  missedFollowUp: true, start: '09:00', end: '19:00',
};

/** Company settings → lead alerts. Same settings as the web's Lead Alerts tab. */
export default function LeadAlertsCard({ value, onChange, editable }: { value: any; onChange: (v: any) => void; editable: boolean }) {
  const v: any = { ...LEAD_ALERT_DEFAULTS, ...(value || {}) };
  const set = (k: string, x: any) => onChange({ ...v, [k]: x });
  const toggle = (k: string, title: string, hint: string) => (
    <View style={s.row}>
      <View style={{ flex: 1 }}>
        <Text style={s.title}>{title}</Text>
        <Text style={s.hint}>{hint}</Text>
      </View>
      <Switch value={!!v[k]} disabled={!editable} onValueChange={x => set(k, x)} />
    </View>
  );
  const field = (k: string, label: string, numeric?: boolean) => (
    <View style={s.row}>
      <Text style={[s.title, { flex: 1 }]}>{label}</Text>
      <TextInput
        style={s.input}
        value={String(v[k])}
        editable={editable}
        maxLength={5}
        keyboardType={numeric ? 'number-pad' : 'numbers-and-punctuation'}
        onChangeText={x => set(k, x)}
      />
    </View>
  );
  return (
    <View style={{ gap: 12 }}>
      {toggle('enabled', 'Lead alerts', 'New leads nobody has called, and missed follow-ups.')}
      {v.enabled ? (
        <>
          {field('firstContactMinutes', 'Remind the salesperson after (minutes)', true)}
          {field('escalateMinutes', 'Then tell admins after (minutes more)', true)}
          {field('start', 'Send alerts from (HH:MM, India time)')}
          {field('end', 'Until (HH:MM)')}
          {toggle('autoReassign', 'Give the lead to someone else', 'When admins are told, also move it to another sales executive.')}
          {toggle('missedFollowUp', 'Missed follow-ups', 'Told an hour after it is missed. Admins get the total once a day.')}
        </>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 13, fontWeight: '600', color: '#000' },
  hint: { fontSize: 11, color: '#64748b' },
  input: { borderWidth: 2, borderColor: '#000', width: 74, paddingVertical: 6, textAlign: 'center', color: '#000' },
});
