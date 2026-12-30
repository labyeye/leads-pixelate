import React, { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, RefreshControl, StyleSheet } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import ScreenHeader from '../components/ScreenHeader';
import Icon from '../components/Icon';
import MeetingCard from '../components/MeetingCard';
import MeetingSetup from '../components/MeetingSetup';
import { dayKey } from '../components/BookMeetingModal';
import { meetingsAPI } from '../services/api';
import Skeleton from '../components/Skeleton';

const firstOfMonth = (d: Date, shift = 0) => new Date(d.getFullYear(), d.getMonth() + shift, 1);

export default function MeetingsScreen({ navigation }: any) {
  const [tab, setTab] = useState<'calendar' | 'setup'>('calendar');
  const [month, setMonth] = useState(() => firstOfMonth(new Date()));
  const [day, setDay] = useState(dayKey(new Date()));
  const [list, setList] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const to = new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59);
    try {
      const r = await meetingsAPI.list({ from: month.toISOString(), to: to.toISOString() });
      setList(r.data);
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
    setLoading(false);
  }, [month]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const byDay: Record<string, any[]> = {};
  list.forEach(m => (byDay[dayKey(new Date(m.start))] ||= []).push(m));
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(month.getDay()).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const shift = (n: number) => {
    const next = firstOfMonth(month, n);
    setMonth(next);
    setDay(dayKey(next));
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#fff' }}>
      <ScreenHeader title="Meetings" icon="videocam-outline" onBack={() => navigation.goBack()} />
      <View style={s.tabs}>
        {(['calendar', 'setup'] as const).map(k => (
          <TouchableOpacity key={k} style={[s.tab, tab === k && s.tabOn]} onPress={() => setTab(k)}>
            <Text style={[s.tabText, tab === k && { color: '#fff' }]}>{k === 'calendar' ? 'Calendar' : 'Setup & guide'}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <ScrollView
        contentContainerStyle={{ padding: 12, paddingBottom: 100 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }>
        {tab === 'setup' ? (
          <MeetingSetup />
        ) : (
          <>
            <View style={s.monthRow}>
              <TouchableOpacity onPress={() => shift(-1)} accessibilityLabel="Previous month" hitSlop={10}>
                <Icon name="chevron-back" size={20} color="#000" />
              </TouchableOpacity>
              <Text style={s.month}>{month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</Text>
              <TouchableOpacity onPress={() => shift(1)} accessibilityLabel="Next month" hitSlop={10}>
                <Icon name="chevron-forward" size={20} color="#000" />
              </TouchableOpacity>
            </View>
            <View style={s.grid}>
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                <Text key={i} style={s.weekday}>{d}</Text>
              ))}
              {cells.map((n, i) => {
                if (!n) return <View key={`e${i}`} style={s.cell} />;
                const key = dayKey(new Date(month.getFullYear(), month.getMonth(), n));
                return (
                  <TouchableOpacity key={key} style={[s.cell, day === key && s.cellOn]} onPress={() => setDay(key)}>
                    <Text style={[s.cellText, day === key && { color: '#fff' }]}>{n}</Text>
                    <View style={[s.dot, byDay[key] && { backgroundColor: day === key ? '#fff' : '#024BAB' }]} />
                  </TouchableOpacity>
                );
              })}
            </View>
            {error ? <Text style={s.error}>{error}</Text> : null}
            {loading ? <Skeleton rows={3} flat /> : null}
            {!loading && !byDay[day] ? <Text style={s.empty}>No meetings on this day. Book one from a lead.</Text> : null}
            {(byDay[day] || []).map(m => (
              <MeetingCard key={m._id} meeting={m} onChange={load} />
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingTop: 10 },
  tab: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 12, paddingVertical: 7 },
  tabOn: { backgroundColor: '#024BAB' },
  tabText: { fontWeight: '700', fontSize: 13, color: '#000' },
  monthRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 16, marginBottom: 8 },
  month: { fontWeight: '700', fontSize: 15, color: '#000' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 12 },
  weekday: { width: '14.28%', textAlign: 'center', fontSize: 11, color: '#64748B' },
  cell: { width: '14.28%', height: 42, alignItems: 'center', justifyContent: 'center' },
  cellOn: { backgroundColor: '#024BAB' },
  cellText: { fontSize: 13, color: '#000' },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 2 },
  error: { color: '#DC2626', marginBottom: 8 },
  empty: { color: '#64748B', fontSize: 13 },
});
