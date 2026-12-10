import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Icon from './Icon';
import { tasksAPI } from '../services/api';
import { dayKey, groupByDay, holidayOf, monthGrid, monthRange, MONTHS, WEEKDAYS, statusOf } from '../lib/taskMeta';

const SW = { holiday: '#FFDE00', deadline: '#dc2626', done: '#16a34a', today: '#024BAB' };
const NB = { shadowColor: '#000', shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 4, height: 4 }, elevation: 4 };

/** Month calendar for the dashboard: task deadlines, completed days and fixed holidays. */
export default function MiniCalendar({
  onAdd,
  onOpenTask,
  width,
}: {
  onAdd?: () => void;
  onOpenTask: (t: any) => void;
  width: number;
}) {
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [tasks, setTasks] = useState<any[]>([]);
  const [sel, setSel] = useState(dayKey(now));

  useEffect(() => {
    let live = true;
    tasksAPI
      .getAll({ ...monthRange(ym.y, ym.m), limit: '500' })
      .then(r => live && setTasks(r.data))
      .catch(() => live && setTasks([]));
    return () => {
      live = false;
    };
  }, [ym]);

  const grid = useMemo(() => monthGrid(ym.y, ym.m), [ym]);
  const byDay = useMemo(() => groupByDay(tasks), [tasks]);
  const today = dayKey(now);
  const step = (d: number) =>
    setYm(({ y, m }) => {
      const n = new Date(y, m + d, 1);
      return { y: n.getFullYear(), m: n.getMonth() };
    });
  const picked = byDay.get(sel) || [];
  const hol = holidayOf(new Date(sel + 'T00:00:00'));
  const cell = Math.floor((width - 32 - 6 * 4) / 7);

  return (
    <View style={[s.card, NB]}>
      <View style={s.head}>
        <Text style={s.title}>Calendar</Text>
        {onAdd ? (
          <TouchableOpacity style={s.add} onPress={onAdd}>
            <Icon name="add-circle-outline" size={14} color="#fff" />
            <Text style={s.addText}>Add Task</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <View style={{ padding: 14 }}>
        <View style={s.nav}>
          <View>
            <Text style={s.month}>{MONTHS[ym.m]}</Text>
            <Text style={s.year}>{ym.y}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <TouchableOpacity style={s.arrow} onPress={() => step(-1)} accessibilityLabel="Previous month">
              <Icon name="chevron-back" size={16} color="#000" />
            </TouchableOpacity>
            <TouchableOpacity style={s.arrow} onPress={() => step(1)} accessibilityLabel="Next month">
              <Icon name="chevron-forward" size={16} color="#000" />
            </TouchableOpacity>
          </View>
        </View>

        <View style={s.row}>
          {WEEKDAYS.map(d => (
            <Text key={d} style={[s.wd, { width: cell }]}>
              {d}
            </Text>
          ))}
        </View>
        <View style={s.gridWrap}>
          {grid.map(d => {
            const k = dayKey(d);
            const list = byDay.get(k) || [];
            const open = list.filter(t => t.status !== 'done');
            const out = d.getMonth() !== ym.m;
            const h = holidayOf(d);
            const kind: keyof typeof SW | null =
              k === today ? 'today' : open.length ? 'deadline' : list.length ? 'done' : h ? 'holiday' : null;
            const filled = kind && !out;
            return (
              <TouchableOpacity
                key={k}
                activeOpacity={0.7}
                onPress={() => setSel(k)}
                style={[
                  s.cell,
                  { width: cell, height: cell, borderColor: out ? '#0000001a' : filled ? '#000' : '#0000004d' },
                  filled && { backgroundColor: SW[kind!] },
                  sel === k && s.cellSel,
                ]}
              >
                <Text style={[s.cellText, out && { color: '#00000040' }, filled && { color: kind === 'holiday' ? '#000' : '#fff' }]}>
                  {d.getDate()}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={s.pickedBox}>
          <Text style={s.pickedLabel}>
            {new Date(sel + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}
            {hol ? ` · ${hol}` : ''}
          </Text>
          {picked.length === 0 ? <Text style={s.none}>No deadlines.</Text> : null}
          {picked.slice(0, 4).map(t => (
            <TouchableOpacity key={t._id} style={s.taskRow} onPress={() => onOpenTask(t)}>
              <View style={[s.dot, { backgroundColor: statusOf(t.status).color }]} />
              <Text style={[s.taskText, t.status === 'done' && { textDecorationLine: 'line-through', color: '#00000066' }]} numberOfLines={1}>
                {t.title}
              </Text>
            </TouchableOpacity>
          ))}
          {picked.length > 4 ? <Text style={s.none}>+{picked.length - 4} more</Text> : null}
        </View>

        <View style={s.legend}>
          {(
            [['Holiday', SW.holiday], ['Deadline', SW.deadline], ['Done', SW.done], ['Today', SW.today]] as const
          ).map(([l, c]) => (
            <View key={l} style={s.legendItem}>
              <View style={[s.swatch, { backgroundColor: c }]} />
              <Text style={s.legendText}>{l}</Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#000' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10, backgroundColor: '#FFDE00', borderBottomWidth: 2, borderBottomColor: '#000' },
  title: { fontSize: 16, fontWeight: '600', color: '#000' },
  add: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#024BAB', borderWidth: 2, borderColor: '#000', paddingHorizontal: 8, paddingVertical: 4 },
  addText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  nav: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  month: { fontSize: 18, fontWeight: '600', color: '#000' },
  year: { fontSize: 11, color: '#00000080' },
  arrow: { width: 32, height: 32, borderWidth: 2, borderColor: '#000', alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', gap: 4, marginBottom: 4 },
  wd: { textAlign: 'center', fontSize: 10, fontWeight: '600', color: '#00000080' },
  gridWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  cell: { borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  cellSel: { borderColor: '#000', borderWidth: 3 },
  cellText: { fontSize: 12, fontWeight: '600', color: '#000' },
  pickedBox: { marginTop: 12, borderTopWidth: 2, borderTopColor: '#000', paddingTop: 10, gap: 6 },
  pickedLabel: { fontSize: 10, fontWeight: '600', color: '#00000080', textTransform: 'uppercase', letterSpacing: 1 },
  none: { fontSize: 12, color: '#00000066' },
  taskRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 2, borderColor: '#00000033', paddingHorizontal: 8, paddingVertical: 6 },
  dot: { width: 8, height: 8 },
  taskText: { flex: 1, fontSize: 12, fontWeight: '600', color: '#000' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 12, height: 12, borderWidth: 2, borderColor: '#000' },
  legendText: { fontSize: 11, fontWeight: '600', color: '#000' },
});
