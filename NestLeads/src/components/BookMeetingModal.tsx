import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Modal, ScrollView, Switch, Alert, StyleSheet } from 'react-native';
import { meetingsAPI } from '../services/api';
import DateTimeField from './DateTimeField';
import Icon from './Icon';
import Skeleton from './Skeleton';

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const timeText = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

// Books a new meeting for `lead`, or moves `meeting` to another time.
export default function BookMeetingModal({
  lead,
  meeting,
  onClose,
  onSaved,
}: {
  lead?: any;
  meeting?: any;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [setup, setSetup] = useState<any>(null);
  const [host, setHost] = useState<string>(meeting?.host?._id || '');
  const [date, setDate] = useState(new Date());
  const [duration, setDuration] = useState(30);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slot, setSlot] = useState('');
  const [title, setTitle] = useState(`Meeting with ${lead?.name || ''}`);
  const [notes, setNotes] = useState('');
  const [sendWhatsApp, setSendWhatsApp] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const requestId = useRef(`${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const day = dayKey(date);

  useEffect(() => {
    meetingsAPI
      .setup()
      .then(({ data }) => {
        setSetup(data);
        setDuration(meeting ? (+new Date(meeting.end) - +new Date(meeting.start)) / 60000 : data.settings.duration);
        setHost(h => h || (data.hosts.find((x: any) => x._id === data.userId) || data.hosts[0])?._id || '');
      })
      .catch(e => setError(e.message));
  }, [meeting]);

  useEffect(() => {
    if (!setup || !host) return;
    let stale = false;
    setSlots(null);
    setSlot('');
    setError('');
    meetingsAPI
      .slots({ host, date: day, duration: String(duration), ...(meeting ? { exclude: meeting._id } : {}) })
      .then(r => !stale && setSlots(r.data))
      .catch(e => {
        if (stale) return;
        setSlots([]);
        setError(e.message);
      });
    return () => {
      stale = true;
    };
  }, [setup, host, day, duration, meeting]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = meeting
        ? await meetingsAPI.update(meeting._id, { action: 'reschedule', start: slot, duration })
        : await meetingsAPI.book({ lead: lead._id, host, start: slot, duration, title, notes, sendWhatsApp, requestId: requestId.current });
      const wa = res.data.whatsappError;
      Alert.alert(meeting ? 'Meeting moved' : 'Meeting booked', wa ? `WhatsApp not sent: ${wa}` : res.data.meetLink);
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const chip = (key: string, label: string, on: boolean, onPress: () => void) => (
    <TouchableOpacity key={key} style={[s.chip, on && s.chipOn]} onPress={onPress}>
      <Text style={[s.chipText, on && { color: '#fff' }]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <View style={s.sheet}>
          <View style={s.head}>
            <Text style={s.heading}>{meeting ? 'Reschedule meeting' : 'Book Google Meet'}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={10} accessibilityLabel="Close">
              <Icon name="close" size={22} color="#000" />
            </TouchableOpacity>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            {!setup ? (
              <Text style={s.text}>{error || 'Loading…'}</Text>
            ) : !setup.hosts.length ? (
              <Text style={s.text}>Google Calendar is not connected yet. Open More → Meetings → Setup.</Text>
            ) : (
              <>
                {!meeting && setup.hosts.length > 1 ? (
                  <>
                    <Text style={s.label}>Host</Text>
                    <View style={s.wrap}>{setup.hosts.map((h: any) => chip(h._id, h.name, host === h._id, () => setHost(h._id)))}</View>
                  </>
                ) : null}
                <Text style={s.label}>Date</Text>
                <DateTimeField value={date} onChange={setDate} withTime={false} />
                <Text style={s.label}>Length (minutes)</Text>
                <View style={s.wrap}>
                  {[15, 30, 45, 60, 90].map(n => chip(String(n), String(n), duration === n, () => setDuration(n)))}
                </View>
                <Text style={s.label}>Free slots</Text>
                {!slots ? (
                  <Skeleton rows={3} flat />
                ) : !slots.length ? (
                  <Text style={s.text}>No free slots on this day.</Text>
                ) : (
                  <View style={s.wrap}>{slots.map(x => chip(x, timeText(x), slot === x, () => setSlot(x)))}</View>
                )}
                {!meeting ? (
                  <>
                    <Text style={s.label}>Title</Text>
                    <TextInput style={s.input} value={title} onChangeText={setTitle} maxLength={140} />
                    <Text style={s.label}>Notes (the lead sees these in the invite)</Text>
                    <TextInput style={[s.input, { minHeight: 70, textAlignVertical: 'top' }]} value={notes} onChangeText={setNotes} multiline />
                    <View style={s.switchRow}>
                      <Text style={[s.text, { flex: 1 }]}>Send link and reminders on WhatsApp</Text>
                      <Switch value={sendWhatsApp} onValueChange={setSendWhatsApp} />
                    </View>
                  </>
                ) : null}
                {error ? <Text style={s.error}>{error}</Text> : null}
                <TouchableOpacity style={[s.save, (!slot || saving) && { opacity: 0.4 }]} disabled={!slot || saving} onPress={save}>
                  <Text style={s.saveText}>{saving ? 'Saving…' : meeting ? 'Move meeting' : 'Book meeting'}</Text>
                </TouchableOpacity>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopWidth: 2, borderColor: '#000', padding: 16, maxHeight: '88%' },
  head: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  heading: { fontSize: 17, fontWeight: '700', color: '#000' },
  label: { fontSize: 12, fontWeight: '700', color: '#000', marginTop: 12, marginBottom: 6 },
  text: { fontSize: 13, color: '#000' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 10, paddingVertical: 6 },
  chipOn: { backgroundColor: '#024BAB' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#000' },
  input: { borderWidth: 2, borderColor: '#000', padding: 9, color: '#000' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 },
  error: { color: '#DC2626', fontSize: 13, marginTop: 10 },
  save: { backgroundColor: '#024BAB', borderWidth: 2, borderColor: '#000', padding: 13, alignItems: 'center', marginTop: 16, marginBottom: 20 },
  saveText: { color: '#fff', fontWeight: '700' },
});
