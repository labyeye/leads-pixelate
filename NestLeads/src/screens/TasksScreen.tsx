import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  StatusBar,
  RefreshControl,
  Animated,
  Easing,
  Dimensions,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '../components/Icon';
import ScreenHeader from '../components/ScreenHeader';
import TaskFormModal from '../components/TaskFormModal';
import { SlideIn } from '../components/motion';
import { tasksAPI, usersAPI } from '../services/api';
import {
  STATUSES, PRIORITIES, priorityOf, isOverdue, fmtDue,
  WEEKDAYS, MONTHS, dayKey, groupByDay, holidayOf, monthGrid,
} from '../lib/taskMeta';

const PRIMARY = '#024BAB';
const W = Dimensions.get('window').width;
const NB = { shadowColor: '#000', shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 3, height: 3 }, elevation: 3 };

type View_ = 'board' | 'list' | 'calendar' | 'insights';
const VIEWS: { key: View_; label: string; icon: string }[] = [
  { key: 'board', label: 'Board', icon: 'grid-outline' },
  { key: 'list', label: 'List', icon: 'list-outline' },
  { key: 'calendar', label: 'Calendar', icon: 'calendar-outline' },
  { key: 'insights', label: 'Insights', icon: 'stats-chart-outline' },
];
const FILTERS = [
  { key: '', label: 'All' },
  { key: 'mine', label: 'Mine' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
];

const Pill = ({ color, children }: { color: string; children: React.ReactNode }) => (
  <View style={[s.pill, { backgroundColor: color }]}>
    <Text style={s.pillText}>{children}</Text>
  </View>
);

/** A bar that grows from zero when it appears. */
function Bar({ pct, color, label, value, sub }: { pct: number; color: string; label: string; value: string | number; sub?: string }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: pct, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [pct, v]);
  return (
    <View style={{ gap: 4 }}>
      <View style={s.rowBetween}>
        <Text style={s.barLabel} numberOfLines={1}>{label}</Text>
        <Text style={s.barLabel}>{value}{sub ? <Text style={{ color: '#dc2626' }}>  {sub}</Text> : null}</Text>
      </View>
      <View style={s.barTrack}>
        <Animated.View style={{ height: '100%', backgroundColor: color, width: v.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] }) }} />
      </View>
    </View>
  );
}

const Panel = ({ title, children, delay = 0 }: { title: string; children: React.ReactNode; delay?: number }) => (
  <SlideIn delay={delay} style={[s.panel, NB]}>
    <View style={s.panelHead}><Text style={s.panelTitle}>{title}</Text></View>
    <View style={{ padding: 14, gap: 10 }}>{children}</View>
  </SlideIn>
);

export default function TasksScreen({ navigation, route }: any) {
  const insets = useSafeAreaInsets();
  const [tasks, setTasks] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [view, setView] = useState<View_>('board');
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<{ open: boolean; task: any | null; due: Date | null }>({ open: false, task: null, due: null });
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [sel, setSel] = useState(dayKey(now));

  const load = useCallback(async (pull = false) => {
    try {
      if (pull) setRefreshing(true);
      const q: Record<string, string> = { limit: '500' };
      if (filter === 'mine') q.assignee = 'me';
      else if (filter) q.due = filter;
      if (search.trim()) q.search = search.trim();
      const r = await tasksAPI.getAll(q);
      setTasks(r.data);
    } catch (e: any) {
      Alert.alert('Could not load tasks', e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [filter, search]);

  useEffect(() => {
    const id = setTimeout(() => load(), search ? 300 : 0);
    return () => clearTimeout(id);
  }, [load, search]);

  useEffect(() => {
    usersAPI.getAll().then(r => setUsers(r.data.filter((u: any) => u.status !== 'inactive'))).catch(() => {});
  }, []);

  // Opened from the dashboard: a specific task, or "new task" (optionally on a date).
  useEffect(() => {
    const p = route?.params;
    if (p?.open) tasksAPI.getById(p.open).then(r => setForm({ open: true, task: r.data, due: null })).catch(() => {});
    else if (p?.new) setForm({ open: true, task: null, due: p.due ? new Date(p.due) : null });
  }, [route?.params]);

  const move = async (t: any, status: string) => {
    const prev = tasks;
    setTasks(ts => ts.map(x => (x._id === t._id ? { ...x, status } : x)));
    try {
      await tasksAPI.setStatus(t._id, status);
    } catch (e: any) {
      setTasks(prev);
      Alert.alert('Could not move task', e.message);
    }
  };

  const openTask = (t: any) => setForm({ open: true, task: t, due: null });
  const stats = useMemo(() => {
    const open = tasks.filter(t => t.status !== 'done');
    return { open: open.length, overdue: open.filter(isOverdue).length, done: tasks.length - open.length };
  }, [tasks]);

  /* ---------- views ---------- */

  const TaskCard = ({ t, compact }: { t: any; compact?: boolean }) => {
    const p = priorityOf(t.priority);
    const idx = STATUSES.findIndex(x => x.key === t.status);
    return (
      <TouchableOpacity activeOpacity={0.8} onPress={() => openTask(t)} style={[s.card, NB]}>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
          {!compact ? (
            <TouchableOpacity onPress={() => move(t, t.status === 'done' ? 'todo' : 'done')} hitSlop={8}>
              <Icon name={t.status === 'done' ? 'checkmark-circle' : 'checkmark-circle-outline'} size={24} color={t.status === 'done' ? '#16a34a' : '#00000066'} />
            </TouchableOpacity>
          ) : null}
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={[s.cardTitle, t.status === 'done' && { textDecorationLine: 'line-through', color: '#00000066' }]}>{t.title}</Text>
            <View style={s.metaRow}>
              <Pill color={p.color}>{p.label}</Pill>
              {t.dueDate ? (
                <View style={s.metaItem}>
                  <Icon name="time-outline" size={12} color={isOverdue(t) ? '#dc2626' : '#00000099'} />
                  <Text style={[s.metaText, isOverdue(t) && { color: '#dc2626' }]}>{fmtDue(t.dueDate)}</Text>
                </View>
              ) : null}
              {(t.attachments || []).length ? <Text style={s.metaText}>📎 {t.attachments.length}</Text> : null}
              {(t.alerts || []).some((a: any) => a.enabled) ? <Icon name="flash-outline" size={12} color="#f59e0b" /> : null}
            </View>
            {(t.assignees || []).length ? <Text style={s.metaText} numberOfLines={1}>{t.assignees.map((a: any) => a.name).join(', ')}</Text> : null}
          </View>
        </View>
        {compact ? (
          <View style={s.moveRow}>
            <TouchableOpacity disabled={idx <= 0} onPress={() => move(t, STATUSES[idx - 1].key)} style={[s.moveBtn, idx <= 0 && { opacity: 0.25 }]}>
              <Icon name="chevron-back" size={16} color="#000" />
            </TouchableOpacity>
            <Text style={s.metaText}>Move</Text>
            <TouchableOpacity disabled={idx >= STATUSES.length - 1} onPress={() => move(t, STATUSES[idx + 1].key)} style={[s.moveBtn, idx >= STATUSES.length - 1 && { opacity: 0.25 }]}>
              <Icon name="chevron-forward" size={16} color="#000" />
            </TouchableOpacity>
          </View>
        ) : null}
      </TouchableOpacity>
    );
  };

  const board = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={W * 0.82 + 12} decelerationRate="fast" contentContainerStyle={{ paddingHorizontal: 16, gap: 12, paddingBottom: 24 }}>
      {STATUSES.map((st, ci) => {
        const col = tasks.filter(t => t.status === st.key);
        return (
          <SlideIn key={st.key} delay={ci * 70} style={[s.column, { width: W * 0.82 }]}>
            <View style={[s.colHead, { backgroundColor: st.color }]}>
              <Text style={s.colTitle}>{st.label.toUpperCase()}</Text>
              <Text style={s.colCount}>{col.length}</Text>
            </View>
            <View style={{ padding: 8, gap: 10 }}>
              {col.map(t => <TaskCard key={t._id} t={t} compact />)}
              {!col.length ? <Text style={s.empty}>No tasks</Text> : null}
            </View>
          </SlideIn>
        );
      })}
    </ScrollView>
  );

  const list = (
    <View style={{ paddingHorizontal: 16, gap: 10, paddingBottom: 24 }}>
      {tasks.map((t, i) => <SlideIn key={t._id} delay={Math.min(i, 8) * 40}><TaskCard t={t} /></SlideIn>)}
    </View>
  );

  const grid = monthGrid(ym.y, ym.m);
  const byDay = groupByDay(tasks);
  const cell = Math.floor((W - 32 - 6 * 4) / 7);
  const step = (d: number) => setYm(({ y, m }) => { const n = new Date(y, m + d, 1); return { y: n.getFullYear(), m: n.getMonth() }; });
  const dayTasks = byDay.get(sel) || [];
  const calendar = (
    <View style={{ paddingHorizontal: 16, gap: 14, paddingBottom: 24 }}>
      <View style={[s.panel, NB]}>
        <View style={[s.panelHead, { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
          <Text style={s.panelTitle}>{MONTHS[ym.m]} {ym.y}</Text>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <TouchableOpacity style={s.arrow} onPress={() => step(-1)}><Icon name="chevron-back" size={16} color="#000" /></TouchableOpacity>
            <TouchableOpacity style={s.arrow} onPress={() => step(1)}><Icon name="chevron-forward" size={16} color="#000" /></TouchableOpacity>
          </View>
        </View>
        <View style={{ padding: 12 }}>
          <View style={{ flexDirection: 'row', gap: 4, marginBottom: 4 }}>
            {WEEKDAYS.map(d => <Text key={d} style={[s.wd, { width: cell }]}>{d}</Text>)}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
            {grid.map(d => {
              const k = dayKey(d);
              const list_ = byDay.get(k) || [];
              const open = list_.filter(t => t.status !== 'done').length;
              const out = d.getMonth() !== ym.m;
              const today = k === dayKey(now);
              const hol = holidayOf(d);
              const bg = today ? PRIMARY : open ? '#dc2626' : list_.length ? '#16a34a' : hol ? '#FFDE00' : '#fff';
              const filled = !out && !!(today || open || list_.length || hol);
              return (
                <TouchableOpacity key={k} onPress={() => setSel(k)} style={[s.cell, { width: cell, height: cell, backgroundColor: filled ? bg : '#fff', borderColor: out ? '#0000001a' : filled ? '#000' : '#0000004d' }, sel === k && { borderWidth: 3, borderColor: '#000' }]}>
                  <Text style={[s.cellText, out && { color: '#00000040' }, filled && { color: hol && !today && !open && !list_.length ? '#000' : '#fff' }]}>{d.getDate()}</Text>
                  {list_.length > 1 && !out ? <Text style={s.cellCount}>{list_.length}</Text> : null}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>
      <View style={{ gap: 10 }}>
        <View style={s.rowBetween}>
          <Text style={s.sectionLabel}>
            {new Date(sel + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}
            {holidayOf(new Date(sel + 'T00:00:00')) ? ` · ${holidayOf(new Date(sel + 'T00:00:00'))}` : ''}
          </Text>
          <TouchableOpacity style={s.smallBtn} onPress={() => setForm({ open: true, task: null, due: new Date(sel + 'T17:00:00') })}>
            <Icon name="add-circle-outline" size={14} color="#000" />
            <Text style={s.smallBtnText}>Add here</Text>
          </TouchableOpacity>
        </View>
        {dayTasks.length === 0 ? <Text style={s.empty}>No deadlines this day.</Text> : dayTasks.map(t => <TaskCard key={t._id} t={t} />)}
      </View>
    </View>
  );

  const insights = useMemo(() => {
    const done = tasks.filter(t => t.status === 'done');
    const open = tasks.filter(t => t.status !== 'done');
    const overdue = open.filter(isOverdue);
    const people = new Map<string, { name: string; open: number; late: number }>();
    for (const t of open) {
      for (const a of t.assignees?.length ? t.assignees : [{ _id: 'none', name: 'Unassigned' }]) {
        const p = people.get(a._id) || { name: a.name, open: 0, late: 0 };
        p.open++;
        if (isOverdue(t)) p.late++;
        people.set(a._id, p);
      }
    }
    return { total: tasks.length, done: done.length, open: open.length, overdue, people: [...people.values()].sort((a, b) => b.open - a.open).slice(0, 8) };
  }, [tasks]);

  const insightsView = (
    <View style={{ paddingHorizontal: 16, gap: 14, paddingBottom: 24 }}>
      <Panel title="Overview">
        <View style={s.tiles}>
          {[['Completion', `${insights.total ? Math.round((insights.done / insights.total) * 100) : 0}%`, '#16a34a'], ['Open', insights.open, PRIMARY], ['Overdue', insights.overdue.length, '#dc2626'], ['Done', insights.done, '#f59e0b']].map(([l, v, c]) => (
            <View key={String(l)} style={s.tile}><Text style={[s.tileVal, { color: String(c) }]}>{v}</Text><Text style={s.tileLabel}>{l}</Text></View>
          ))}
        </View>
      </Panel>
      <Panel title="By status" delay={60}>
        {STATUSES.map(st => <Bar key={st.key} label={st.label} color={st.color} value={tasks.filter(t => t.status === st.key).length} pct={(tasks.filter(t => t.status === st.key).length / Math.max(1, tasks.length)) * 100} />)}
      </Panel>
      <Panel title="Open by priority" delay={120}>
        {PRIORITIES.map(p => { const n = tasks.filter(t => t.priority === p.key && t.status !== 'done').length; return <Bar key={p.key} label={p.label} color={p.color} value={n} pct={(n / Math.max(1, insights.open)) * 100} />; })}
      </Panel>
      <Panel title="Team workload" delay={180}>
        {insights.people.length === 0 ? <Text style={s.empty}>Nothing open.</Text> : insights.people.map(p => <Bar key={p.name} label={p.name} color={PRIMARY} value={`${p.open} open`} sub={p.late ? `${p.late} late` : undefined} pct={(p.open / Math.max(1, insights.people[0].open)) * 100} />)}
      </Panel>
      <Panel title={`Overdue (${insights.overdue.length})`} delay={240}>
        {insights.overdue.length === 0 ? <Text style={s.empty}>Nothing overdue.</Text> : insights.overdue.slice(0, 6).map(t => (
          <TouchableOpacity key={t._id} onPress={() => openTask(t)} style={s.overdueRow}>
            <Text style={s.cardTitle} numberOfLines={1}>{t.title}</Text>
            <Text style={[s.metaText, { color: '#dc2626' }]}>Was due {fmtDue(t.dueDate)}</Text>
          </TouchableOpacity>
        ))}
      </Panel>
    </View>
  );

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />
      <ScreenHeader
        title="Tasks"
        icon="checkmark-circle-outline"
        onBack={() => navigation.goBack()}
        right={
          <TouchableOpacity onPress={() => setForm({ open: true, task: null, due: null })} style={s.newBtn}>
            <Icon name="add-circle-outline" size={16} color="#fff" />
            <Text style={s.newText}>New</Text>
          </TouchableOpacity>
        }
      />

      <View style={s.statsRow}>
        {[['Open', stats.open, PRIMARY], ['Overdue', stats.overdue, '#dc2626'], ['Done', stats.done, '#16a34a']].map(([l, v, c]) => (
          <View key={String(l)} style={[s.stat, { borderColor: '#000' }]}><Text style={[s.statVal, { color: String(c) }]}>{v}</Text><Text style={s.statLabel}>{String(l).toUpperCase()}</Text></View>
        ))}
      </View>

      <View style={s.searchBox}>
        <Icon name="search-outline" size={16} color="#000" />
        <TextInput style={s.searchInput} value={search} onChangeText={setSearch} placeholder="Search tasks..." placeholderTextColor="#00000066" />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.filterRow}>
        {FILTERS.map(f => (
          <TouchableOpacity key={f.key} onPress={() => setFilter(f.key)} style={[s.filter, filter === f.key && { backgroundColor: PRIMARY }]}>
            <Text style={[s.filterText, filter === f.key && { color: '#fff' }]}>{f.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <View style={s.tabs}>
        {VIEWS.map(v => (
          <TouchableOpacity key={v.key} onPress={() => setView(v.key)} style={[s.tab, view === v.key && { backgroundColor: '#FFDE00' }]}>
            <Icon name={v.icon} size={15} color="#000" />
            <Text style={s.tabText}>{v.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading ? (
        <View style={s.center}><ActivityIndicator size="large" color={PRIMARY} /></View>
      ) : (
        <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={PRIMARY} />} contentContainerStyle={{ paddingTop: 12, paddingBottom: insets.bottom + 24 }}>
          {tasks.length === 0 && view !== 'calendar' ? (
            <View style={s.center}>
              <Icon name="checkmark-circle-outline" size={40} color="#00000033" />
              <Text style={s.empty}>{search || filter ? 'No tasks match' : 'No tasks yet'}</Text>
            </View>
          ) : view === 'board' ? board : view === 'list' ? list : view === 'calendar' ? calendar : insightsView}
        </ScrollView>
      )}

      <TaskFormModal
        visible={form.open}
        task={form.task}
        defaultDue={form.due}
        users={users}
        onClose={() => { setForm({ open: false, task: null, due: null }); navigation.setParams?.({ open: undefined, new: undefined, due: undefined }); }}
        onSaved={() => { setForm({ open: false, task: null, due: null }); navigation.setParams?.({ open: undefined, new: undefined, due: undefined }); load(); }}
        onDeleted={() => { setForm({ open: false, task: null, due: null }); load(); }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F8F9FA' },
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60, gap: 8 },
  newBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: PRIMARY, borderWidth: 2, borderColor: '#000', paddingHorizontal: 10, paddingVertical: 6 },
  newText: { color: '#fff', fontWeight: '600', fontSize: 12 },
  statsRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12 },
  stat: { flex: 1, borderWidth: 2, backgroundColor: '#fff', paddingVertical: 8, alignItems: 'center' },
  statVal: { fontSize: 22, fontWeight: '600' },
  statLabel: { fontSize: 9, letterSpacing: 1.2, color: '#00000080', fontWeight: '600' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 12, borderWidth: 2, borderColor: '#000', backgroundColor: '#fff', paddingHorizontal: 10 },
  searchInput: { flex: 1, paddingVertical: 8, fontSize: 14, color: '#000' },
  filterRow: { paddingHorizontal: 16, paddingVertical: 10, gap: 6 },
  filter: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 12, paddingVertical: 5, backgroundColor: '#fff' },
  filterText: { fontSize: 12, fontWeight: '600', color: '#000' },
  tabs: { flexDirection: 'row', marginHorizontal: 16, borderWidth: 2, borderColor: '#000', backgroundColor: '#fff' },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 9, borderRightWidth: 1, borderRightColor: '#000' },
  tabText: { fontSize: 11, fontWeight: '600', color: '#000' },
  column: { borderWidth: 2, borderColor: '#000', backgroundColor: '#0000000a', alignSelf: 'flex-start' },
  colHead: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 2, borderBottomColor: '#000' },
  colTitle: { color: '#fff', fontWeight: '600', fontSize: 12, letterSpacing: 1.2 },
  colCount: { color: '#fff', fontWeight: '600', fontSize: 12 },
  card: { borderWidth: 2, borderColor: '#000', backgroundColor: '#fff', padding: 12, gap: 8 },
  cardTitle: { fontSize: 14, fontWeight: '600', color: '#000' },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  metaText: { fontSize: 11, color: '#00000099', fontWeight: '500' },
  pill: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 6, paddingVertical: 1 },
  pillText: { color: '#fff', fontSize: 9, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 },
  moveRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#00000020', paddingTop: 8 },
  moveBtn: { width: 36, height: 28, borderWidth: 2, borderColor: '#000', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  empty: { textAlign: 'center', color: '#00000066', fontSize: 12, paddingVertical: 8 },
  panel: { borderWidth: 2, borderColor: '#000', backgroundColor: '#fff' },
  panelHead: { backgroundColor: '#FFDE00', paddingHorizontal: 14, paddingVertical: 9, borderBottomWidth: 2, borderBottomColor: '#000' },
  panelTitle: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1.2, color: '#000' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  barLabel: { fontSize: 12, fontWeight: '600', color: '#000', flexShrink: 1 },
  barTrack: { height: 12, borderWidth: 2, borderColor: '#000', backgroundColor: '#fff' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '48%', borderWidth: 2, borderColor: '#000', paddingVertical: 10, alignItems: 'center' },
  tileVal: { fontSize: 24, fontWeight: '600' },
  tileLabel: { fontSize: 10, letterSpacing: 1, color: '#00000080', textTransform: 'uppercase' },
  overdueRow: { borderWidth: 2, borderColor: '#00000033', padding: 10, gap: 2 },
  arrow: { width: 30, height: 30, borderWidth: 2, borderColor: '#000', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  wd: { textAlign: 'center', fontSize: 10, fontWeight: '600', color: '#00000080' },
  cell: { borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  cellText: { fontSize: 12, fontWeight: '600', color: '#000' },
  cellCount: { position: 'absolute', bottom: 1, right: 3, fontSize: 8, fontWeight: '700', color: '#fff' },
  sectionLabel: { fontSize: 11, fontWeight: '600', color: '#00000080', textTransform: 'uppercase', letterSpacing: 1, flexShrink: 1 },
  smallBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 2, borderColor: '#000', backgroundColor: '#FFDE00', paddingHorizontal: 8, paddingVertical: 4 },
  smallBtnText: { fontSize: 11, fontWeight: '600', color: '#000' },
});
