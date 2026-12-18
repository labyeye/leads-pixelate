import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { meetingsAPI } from '../services/api';
import BookMeetingModal from './BookMeetingModal';
import MeetingCard from './MeetingCard';
import Icon from './Icon';

export default function LeadMeetings({ lead }: { lead: any }) {
  const [list, setList] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => {
    meetingsAPI.list({ lead: lead._id }).then(r => setList(r.data)).catch(() => setList([]));
  }, [lead._id]);
  useEffect(load, [load]);

  return (
    <View style={{ marginTop: 10 }}>
      <TouchableOpacity style={s.btn} onPress={() => setOpen(true)}>
        <Icon name="videocam-outline" size={16} color="#024BAB" />
        <Text style={s.text}>Book meeting</Text>
      </TouchableOpacity>
      {[...list].reverse().map(m => (
        <MeetingCard key={m._id} meeting={m} onChange={load} showDate />
      ))}
      {open ? <BookMeetingModal lead={lead} onClose={() => setOpen(false)} onSaved={load} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  btn: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#000', padding: 9, marginBottom: 8, backgroundColor: '#fff' },
  text: { fontWeight: '700', color: '#000', fontSize: 13 },
});
