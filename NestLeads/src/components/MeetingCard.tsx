import React, { useState } from 'react';
import { View, Text, TouchableOpacity, Linking, Alert, Share, StyleSheet } from 'react-native';
import { meetingsAPI } from '../services/api';
import BookMeetingModal, { timeText } from './BookMeetingModal';

const STATUS: Record<string, [string, string]> = {
  scheduled: ['Scheduled', '#DBEAFE'],
  completed: ['Completed', '#DCFCE7'],
  no_show: ['No-show', '#FFEDD5'],
  cancelled: ['Cancelled', '#FEE2E2'],
};

export default function MeetingCard({ meeting: m, onChange, showDate }: { meeting: any; onChange: () => void; showDate?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const ended = new Date(m.end) < new Date();

  const act = async (action: string) => {
    setBusy(true);
    try {
      const res = await meetingsAPI.update(m._id, { action });
      if (res.data.whatsappError) Alert.alert('WhatsApp not sent', res.data.whatsappError);
      onChange();
    } catch (e: any) {
      Alert.alert("Couldn't update meeting", e.message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = () =>
    Alert.alert('Cancel meeting?', 'The lead will be told.', [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Cancel meeting', style: 'destructive', onPress: () => act('cancel') },
    ]);

  const btn = (label: string, onPress: () => void, primary?: boolean) => (
    <TouchableOpacity key={label} style={[s.btn, primary && s.primary]} onPress={onPress} disabled={busy}>
      <Text style={[s.btnText, primary && { color: '#fff' }]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={s.card}>
      <View style={s.row}>
        <Text style={s.title}>{m.title}</Text>
        <Text style={[s.badge, { backgroundColor: STATUS[m.status][1] }]}>{STATUS[m.status][0]}</Text>
      </View>
      <Text style={s.sub}>
        {showDate ? `${new Date(m.start).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} · ` : ''}
        {timeText(m.start)} – {timeText(m.end)} · {m.lead?.name || 'Deleted lead'} · with {m.host?.name}
      </Text>
      {m.status === 'scheduled' && m.sendWhatsApp && !m.whatsappError ? (
        <Text style={[s.sub, m.response === 'accepted' && { color: '#15803D' }, m.response === 'declined' && { color: '#DC2626' }]}>
          {m.response === 'accepted' ? 'Accepted by lead' : m.response === 'declined' ? 'Declined by lead: reschedule or cancel' : "Waiting for the lead's reply"}
        </Text>
      ) : null}
      {m.whatsappError ? <Text style={s.error}>WhatsApp: {m.whatsappError}</Text> : null}
      {m.status === 'scheduled' ? (
        <View style={s.actions}>
          {!ended ? (
            <>
              {btn('Join', () => Linking.openURL(m.meetLink), true)}
              {btn('Share link', () => Share.share({ message: m.meetLink }))}
              {btn('Reschedule', () => setMoving(true))}
              {btn('Resend WhatsApp', () => act('resend'))}
              {btn('Cancel', cancel)}
            </>
          ) : null}
          {new Date(m.start) < new Date() ? (
            <>
              {btn('Mark completed', () => act('completed'))}
              {btn('No-show', () => act('no_show'))}
            </>
          ) : null}
        </View>
      ) : null}
      {moving ? <BookMeetingModal meeting={m} lead={m.lead} onClose={() => setMoving(false)} onSaved={onChange} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderWidth: 2, borderColor: '#000', backgroundColor: '#fff', padding: 10, marginBottom: 8 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  title: { flex: 1, fontWeight: '700', fontSize: 14, color: '#000' },
  badge: { borderWidth: 1, borderColor: '#000', paddingHorizontal: 6, fontSize: 11, color: '#000' },
  sub: { fontSize: 12, color: '#64748B', marginTop: 3 },
  error: { fontSize: 12, color: '#DC2626', marginTop: 3 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  btn: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 9, paddingVertical: 5 },
  primary: { backgroundColor: '#024BAB' },
  btnText: { fontSize: 12, fontWeight: '600', color: '#000' },
});
