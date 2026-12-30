import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Icon from './Icon';
import { tasksAPI } from '../services/api';
import { fmtDue, isOverdue, priorityOf, statusOf } from '../lib/taskMeta';
import Skeleton from './Skeleton';

const NB = { shadowColor: '#000', shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 4, height: 4 }, elevation: 4 };

/** Dashboard card: my open tasks, overdue and soonest-due first. */
export default function MyTasksCard({ onOpen, onViewAll }: { onOpen: (t: any) => void; onViewAll: () => void }) {
  const [tasks, setTasks] = useState<any[] | null>(null);
  useEffect(() => {
    tasksAPI
      .getAll({ assignee: 'me', limit: '200' })
      .then(r => setTasks(r.data.filter((t: any) => t.status !== 'done')))
      .catch(() => setTasks([]));
  }, []);
  const rows = [...(tasks || [])]
    .sort((a, b) => (a.dueDate ? +new Date(a.dueDate) : Infinity) - (b.dueDate ? +new Date(b.dueDate) : Infinity))
    .slice(0, 5);

  return (
    <View style={[s.card, NB]}>
      <View style={s.head}>
        <Icon name="checkmark-circle-outline" size={16} color="#fff" />
        <Text style={s.title}>My Tasks</Text>
        <TouchableOpacity onPress={onViewAll} style={s.viewAll}>
          <Text style={s.viewAllText}>View all →</Text>
        </TouchableOpacity>
      </View>
      <View style={{ padding: 12, gap: 8 }}>
        {tasks === null ? <Skeleton /> : null}
        {tasks && rows.length === 0 ? <Text style={s.none}>Nothing pending. Nice work!</Text> : null}
        {rows.map(t => (
          <TouchableOpacity key={t._id} style={s.row} onPress={() => onOpen(t)}>
            <View style={[s.bar, { backgroundColor: priorityOf(t.priority).color }]} />
            <View style={{ flex: 1 }}>
              <Text style={s.rowTitle} numberOfLines={1}>{t.title}</Text>
              <Text style={[s.rowSub, isOverdue(t) && { color: '#dc2626', fontWeight: '600' }]}>{fmtDue(t.dueDate)}</Text>
            </View>
            <View style={[s.pill, { backgroundColor: statusOf(t.status).color }]}>
              <Text style={s.pillText}>{statusOf(t.status).label}</Text>
            </View>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#000' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#024BAB', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: '#000' },
  title: { flex: 1, color: '#fff', fontSize: 16, fontWeight: '600' },
  viewAll: { borderWidth: 2, borderColor: '#fff', paddingHorizontal: 8, paddingVertical: 2 },
  viewAllText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  none: { textAlign: 'center', color: '#00000066', fontSize: 12, paddingVertical: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 2, borderColor: '#00000033', paddingHorizontal: 10, paddingVertical: 8 },
  bar: { width: 8, height: 30, borderWidth: 1, borderColor: '#000' },
  rowTitle: { fontSize: 13, fontWeight: '600', color: '#000' },
  rowSub: { fontSize: 11, color: '#00000099' },
  pill: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 6, paddingVertical: 1 },
  pillText: { color: '#fff', fontSize: 9, fontWeight: '600', textTransform: 'uppercase' },
});
