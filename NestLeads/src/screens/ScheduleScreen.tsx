import React, { useState, useMemo, useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  StatusBar,
  Alert,
  ScrollView,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '../components/Icon';
import { navigateToLead } from '../navigation/navigationRef';
import ScreenHeader from '../components/ScreenHeader';

import WhatsAppLogo from '../components/WhatsAppLogo';
import { leadsAPI } from '../services/api';
import {
  getStatusColor,
  getStatusLabel,
  getContactTagStyle,
  contactTagsEnabled,
} from '../constants/statusConstants';
import UserAvatar from '../components/UserAvatar';

const PRIMARY = '#024BAB';
const SECONDARY = '#FF751F';
const toLocalKey = (v: any): string | undefined => {
  if (!v) return undefined;
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v).slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

type Mode = 'followup' | 'visit';
const MODES: Record<
  Mode,
  { field: string; label: string; plural: string; icon: string; accent: string }
> = {
  followup: {
    field: 'followUpDate',
    label: 'Follow-ups',
    plural: 'follow-ups',
    icon: 'calendar-outline',
    accent: PRIMARY,
  },
  visit: {
    field: 'visitScheduledDate',
    label: 'Visits',
    plural: 'visits',
    icon: 'business-outline',
    accent: SECONDARY,
  },
};

export default function ScheduleScreen({ navigation }: any) {
  const insets = useSafeAreaInsets();
  const [allLeads, setAllLeads] = useState<any[]>([]);
  const [mode, setMode] = useState<Mode>('followup');
  const [loading, setLoading] = useState(true);
  const [current, setCurrent] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<'ALL' | 'HOT' | 'WARM' | 'COLD'>('ALL');

  // Reload every time the tab opens, so a lead just converted, dropped or rescheduled is right.
  useFocusEffect(useCallback(() => {
    (async () => {
      try {
        const res = await leadsAPI.getAllPages();
        setAllLeads(res.data || []);
      } catch (e: any) {
        Alert.alert('Error', e.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []));

  const { field, plural, icon, accent } = MODES[mode];
  const leads = useMemo(
    () =>
      allLeads.filter(
        l =>
          !!l[field] &&
          !['WON', 'DROP'].includes(l.status) &&
          (tagFilter === 'ALL' || l.contactTag === tagFilter),
      ),
    [allLeads, field, tagFilter],
  );

  const year = current.getFullYear();
  const month = current.getMonth();

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  const dateKey = (d: number) =>
    `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  const dayMap = useMemo(() => {
    const map: Record<string, any[]> = {};
    leads.forEach(l => {
      const d = toLocalKey(l[field]);
      if (d) {
        if (!map[d]) map[d] = [];
        map[d].push(l);
      }
    });
    return map;
  }, [leads]);

  const todayStr = toLocalKey(new Date()) as string;
  // Overdue: date already passed and the lead is still open (same rule as web calendars).
  const [showOverdue, setShowOverdue] = useState(false);
  const overdue = useMemo(
    () =>
      leads
        .filter(l => {
          const k = toLocalKey(l[field]);
          return !!k && k < todayStr;
        })
        .sort((a, b) => new Date(a[field]).getTime() - new Date(b[field]).getTime()),
    [leads, field, todayStr],
  );
  const selectedLeads = showOverdue ? overdue : selectedDate ? dayMap[selectedDate] || [] : [];
  const totalThisMonth = Object.keys(dayMap)
    .filter(d => d.startsWith(`${year}-${String(month + 1).padStart(2, '0')}`))
    .reduce((a, d) => a + dayMap[d].length, 0);

  const goToLead = navigateToLead;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />

      {/* Header */}
      <ScreenHeader icon="calendar-outline" title="Schedule" onBack={() => navigation.goBack()} right={
          <>
        <View style={{ flex: 1 }}>
        </View>
        <View style={[styles.headerBadge, { backgroundColor: accent }]}>
          <Icon name={icon} size={13} color="#fff" />
          <Text style={styles.headerBadgeText}>
            {totalThisMonth} this month
          </Text>
        </View>
          </>
        } />

      <View style={styles.toggle}>
        {(Object.keys(MODES) as Mode[]).map(m => (
          <TouchableOpacity
            key={m}
            style={[
              styles.toggleBtn,
              mode === m && { backgroundColor: MODES[m].accent },
            ]}
            onPress={() => {
              setMode(m);
              setSelectedDate(null);
              setShowOverdue(false);
            }}
          >
            <Icon
              name={MODES[m].icon}
              size={14}
              color={mode === m ? '#fff' : '#000'}
            />
            <Text style={[styles.toggleText, mode === m && { color: '#fff' }]}>
              {MODES[m].label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {contactTagsEnabled() && (
        <View style={styles.tagBar}>
          {(['ALL', 'HOT', 'WARM', 'COLD'] as const).map(t => {
            const on = tagFilter === t;
            const tc = t === 'ALL' ? null : getContactTagStyle(t);
            return (
              <TouchableOpacity
                key={t}
                onPress={() => setTagFilter(t)}
                style={[
                  styles.tagChip,
                  on && { backgroundColor: tc ? tc.bg : '#000' },
                ]}
              >
                {tc && !on && (
                  <View style={[styles.tagDot, { backgroundColor: tc.bg }]} />
                )}
                <Text
                  style={[
                    styles.tagChipText,
                    on && { color: tc ? tc.text : '#fff' },
                  ]}
                >
                  {t === 'ALL' ? 'All tags' : t}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {!loading && overdue.length > 0 && (
        <TouchableOpacity
          onPress={() => {
            setShowOverdue(v => !v);
            setSelectedDate(null);
          }}
          style={{
            marginHorizontal: 16,
            marginBottom: 8,
            borderWidth: 2,
            borderColor: '#000',
            paddingVertical: 8,
            paddingHorizontal: 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            backgroundColor: showOverdue ? '#dc2626' : '#fee2e2',
          }}
        >
          <Icon name="alert-circle-outline" size={16} color={showOverdue ? '#fff' : '#dc2626'} />
          <Text style={{ flex: 1, fontWeight: '600', color: showOverdue ? '#fff' : '#dc2626' }}>
            {overdue.length} overdue {plural}
          </Text>
          <Text style={{ fontSize: 12, color: showOverdue ? '#fff' : '#dc2626' }}>{showOverdue ? 'Hide' : 'Show'}</Text>
        </TouchableOpacity>
      )}

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={PRIMARY} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        >
          {/* Month navigator */}
          <View style={styles.monthNav}>
            <TouchableOpacity
              style={styles.navBtn}
              onPress={() => setCurrent(new Date(year, month - 1, 1))}
            >
              <Icon name="chevron-back" size={20} color="#000" />
            </TouchableOpacity>
            <View style={styles.monthCenter}>
              <Text style={styles.monthLabel}>{MONTHS[month]}</Text>
              <Text style={styles.yearLabel}>{year}</Text>
            </View>
            <TouchableOpacity
              style={styles.navBtn}
              onPress={() => setCurrent(new Date(year, month + 1, 1))}
            >
              <Icon name="chevron-forward" size={20} color="#000" />
            </TouchableOpacity>
          </View>

          {/* Calendar card */}
          <View style={styles.calCard}>
            {/* Day headers */}
            <View style={styles.weekRow}>
              {DAYS.map((d, i) => (
                <View key={i} style={styles.dayHeader}>
                  <Text
                    style={[
                      styles.dayHeaderText,
                      (i === 0 || i === 6) && styles.dayHeaderWeekend,
                    ]}
                  >
                    {d}
                  </Text>
                </View>
              ))}
            </View>
            <View style={styles.calDivider} />

            {/* Grid */}
            <View style={styles.grid}>
              {weeks.map((week, w) => (
                <View key={w} style={styles.weekGridRow}>
              {week.map((day, c) => {
                const i = c;
                if (!day) return <View key={c} style={styles.dayCell} />;
                const key = dateKey(day);
                const count = dayMap[key]?.length || 0;
                const isToday = key === todayStr;
                const isSelected = key === selectedDate;
                const isPast = key < todayStr;
                const isWeekend = i % 7 === 0 || i % 7 === 6;
                return (
                  <TouchableOpacity
                    key={c}
                    style={[
                      styles.dayCell,
                      isWeekend && !isSelected && styles.dayCellWeekend,
                      isToday && styles.dayCellToday,
                      isSelected && [
                        styles.dayCellSelected,
                        { backgroundColor: accent },
                      ],
                      isPast && !isToday && !isSelected && styles.dayCellPast,
                    ]}
                    onPress={() => {
                      setShowOverdue(false);
                      setSelectedDate(isSelected ? null : key);
                    }}
                  >
                    <Text
                      style={[
                        styles.dayText,
                        isWeekend && !isSelected && styles.dayTextWeekend,
                        isToday && styles.dayTextToday,
                        isSelected && styles.dayTextSelected,
                        isPast && !isToday && !isSelected && styles.dayTextPast,
                      ]}
                    >
                      {day}
                    </Text>
                    {count > 0 && (
                      <View
                        style={[
                          styles.dot,
                          isSelected && styles.dotSelected,
                          isPast && !isSelected && styles.dotPast,
                        ]}
                      >
                        <Text style={styles.dotText}>{count}</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
                </View>
              ))}
            </View>
          </View>

          {/* Legend */}
          <View style={styles.legend}>
            <View style={styles.legendItem}>
              <View
                style={[
                  styles.legendDot,
                  { backgroundColor: PRIMARY, borderColor: '#000' },
                ]}
              />
              <Text style={styles.legendText}>Today</Text>
            </View>
            <View style={styles.legendItem}>
              <View
                style={[styles.legendDot, { backgroundColor: SECONDARY }]}
              />
              <Text style={styles.legendText}>Has {plural}</Text>
            </View>
            <View style={styles.legendItem}>
              <View
                style={[styles.legendDot, { backgroundColor: '#94a3b8' }]}
              />
              <Text style={styles.legendText}>Past</Text>
            </View>
          </View>

          {/* Selected day panel */}
          {(selectedDate || showOverdue) && (
            <View style={styles.panel}>
              <View style={styles.panelHeader}>
                <View
                  style={[styles.panelIconBox, { backgroundColor: accent }]}
                >
                  <Icon name={icon} size={14} color="#fff" />
                </View>
                <Text style={styles.panelTitle}>
                  {showOverdue || !selectedDate
                    ? `Overdue ${plural}`
                    : new Date(selectedDate + 'T00:00:00').toLocaleDateString('en-IN', {
                        weekday: 'long',
                        day: 'numeric',
                        month: 'long',
                      })}
                </Text>
                <View style={[styles.panelBadge, { backgroundColor: accent }]}>
                  <Text style={styles.panelBadgeText}>
                    {selectedLeads.length}
                  </Text>
                </View>
              </View>

              {selectedLeads.length === 0 ? (
                <View style={styles.emptyPanel}>
                  <Icon
                    name="checkmark-circle-outline"
                    size={28}
                    color="#22c55e"
                  />
                  <Text style={styles.emptyPanelText}>
                    No {plural} this day
                  </Text>
                </View>
              ) : (
                selectedLeads.map((l: any, idx: number) => {
                  const sc = getStatusColor(l.status);
                  const time = new Date(l[field]).toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  return (
                    <TouchableOpacity
                      key={l._id}
                      style={styles.leadCard}
                      onPress={() => goToLead(l._id)}
                      activeOpacity={0.75}
                    >
                      {mode === 'visit' ? (
                        <View
                          style={[
                            styles.timeBox,
                            {
                              backgroundColor:
                                idx % 2 === 0 ? PRIMARY : SECONDARY,
                            },
                          ]}
                        >
                          <Icon name="time-outline" size={11} color="#fff" />
                          <Text style={styles.timeText}>{time}</Text>
                        </View>
                      ) : (
                        <UserAvatar
                          name={l.assignedTo?.name || l.name}
                          avatar={l.assignedTo?.avatar}
                          size={38}
                          index={idx}
                        />
                      )}
                      <View style={styles.leadInfo}>
                        <Text style={styles.leadName} numberOfLines={1}>
                          {l.name}
                        </Text>
                        <Text style={styles.leadSub} numberOfLines={1}>
                          {l.company || l.phone || '—'}
                        </Text>
                        <View
                          style={[
                            styles.statusPill,
                            { backgroundColor: sc.bg },
                          ]}
                        >
                          <Text
                            style={[styles.statusPillText, { color: sc.text }]}
                          >
                            {getStatusLabel(l.status)}
                          </Text>
                        </View>
                        {l.contactTag ? (
                          <View
                            style={[
                              styles.statusPill,
                              { backgroundColor: getContactTagStyle(l.contactTag).bg },
                            ]}
                          >
                            <Text
                              style={[
                                styles.statusPillText,
                                { color: getContactTagStyle(l.contactTag).text },
                              ]}
                            >
                              {l.contactTag}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <View style={styles.leadActions}>
                        {l.phone && (
                          <TouchableOpacity
                            style={[
                              styles.actionBtn,
                              { backgroundColor: '#22c55e' },
                            ]}
                            onPress={() => Linking.openURL(`tel:${l.phone}`)}
                          >
                            <Icon name="call-outline" size={14} color="#fff" />
                          </TouchableOpacity>
                        )}
                        {l.phone && (
                          <TouchableOpacity
                            style={[
                              styles.actionBtn,
                              { backgroundColor: '#25D366' },
                            ]}
                            onPress={() =>
                              Linking.openURL(
                                `whatsapp://send?phone=${l.phone}`,
                              )
                            }
                          >
                            <View style={styles.whatsappLogoChip}>
                              <WhatsAppLogo size={11} />
                            </View>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={[
                            styles.actionBtn,
                            { backgroundColor: PRIMARY },
                          ]}
                          onPress={() => goToLead(l._id)}
                        >
                          <Icon name="arrow-forward" size={14} color="#fff" />
                        </TouchableOpacity>
                      </View>
                    </TouchableOpacity>
                  );
                })
              )}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 12,
    backgroundColor: '#fff',
  },
  backBtn: {
    width: 36,
    height: 36,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 16, fontWeight: '500', color: '#000' },
  headerSub: { fontSize: 10, color: '#64748b' },
  headerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: PRIMARY,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#000',
  },
  headerBadgeText: { fontSize: 11, fontWeight: '500', color: '#fff' },
  divider: { height: 2, backgroundColor: '#000' },
  tagBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  tagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 2,
    borderColor: '#000',
    backgroundColor: '#fff',
  },
  tagDot: { width: 9, height: 9, borderWidth: 1, borderColor: '#000', borderRadius: 5 },
  tagChipText: { fontSize: 12, fontWeight: '700', color: '#000' },
  toggle: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  toggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#000',
    backgroundColor: '#fff',
  },
  toggleText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#000',
    textTransform: 'uppercase',
  },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  monthNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  navBtn: {
    width: 40,
    height: 40,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  monthCenter: { alignItems: 'center' },
  monthLabel: { fontSize: 20, fontWeight: '500', color: '#000' },
  yearLabel: { fontSize: 12, color: '#64748b', fontWeight: '500' },

  calCard: {
    margin: 12,
    backgroundColor: '#fff',
    borderWidth: 2,
    borderRadius: 8,
    borderRightWidth: 5,
    borderBottomWidth: 5,
    borderRightColor: '#0A0A0A',
    borderBottomColor: '#0A0A0A',
    borderColor: '#000',
  },
  weekRow: { flexDirection: 'row', paddingVertical: 4 },
  dayHeader: { flex: 1, alignItems: 'center', paddingVertical: 8 },
  dayHeaderText: {
    fontSize: 10,
    fontWeight: '500',
    color: '#64748b',
    textTransform: 'uppercase',
  },
  dayHeaderWeekend: { color: SECONDARY },
  calDivider: { height: 2, backgroundColor: '#000' },
  grid: {},
  dayCell: {
    flex: 1,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0.5,
    borderColor: '#e2e8f0',
  },
  weekGridRow: { flexDirection: 'row' },
  dayCellWeekend: { backgroundColor: '#fafafa' },
  dayCellToday: {
    borderWidth: 2,
    borderRadius: 8,
    borderColor: PRIMARY,
    zIndex: 1,
  },
  dayCellSelected: { backgroundColor: PRIMARY },
  dayCellPast: { opacity: 0.45 },
  dayText: { fontSize: 14, fontWeight: '500', color: '#000' },
  dayTextWeekend: { color: '#64748b' },
  dayTextToday: { color: PRIMARY, fontWeight: '500' },
  dayTextSelected: { color: '#fff', fontWeight: '500' },
  dayTextPast: { color: '#94a3b8' },
  dot: {
    position: 'absolute',
    bottom: 5,
    minWidth: 18,
    height: 18,
    backgroundColor: SECONDARY,
    borderWidth: 1,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  dotSelected: { backgroundColor: '#fff' },
  dotPast: { backgroundColor: '#94a3b8' },
  dotText: { fontSize: 9, fontWeight: '500', color: '#fff' },

  legend: {
    flexDirection: 'row',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 12, height: 12, borderWidth: 1,borderRadius:80, borderColor: '#000' },
  legendText: { fontSize: 11, color: '#64748b', fontWeight: '500' },

  panel: {
    margin: 12,
    marginTop: 4,
    backgroundColor: '#fff',
    borderWidth: 2,
    borderRadius: 8,
    borderRightWidth: 5,
    borderBottomWidth: 5,
    borderRightColor: '#0A0A0A',
    borderBottomColor: '#0A0A0A',
    borderColor: '#000',
    padding: 14,
  },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  panelIconBox: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#000',
  },
  panelTitle: { flex: 1, fontSize: 13, fontWeight: '500', color: '#000' },
  panelBadge: {
    backgroundColor: PRIMARY,
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#000',
  },
  panelBadgeText: { fontSize: 12, fontWeight: '500', color: '#fff' },

  emptyPanel: { alignItems: 'center', paddingVertical: 20, gap: 8 },
  emptyPanelText: { fontSize: 13, color: '#64748b', fontWeight: '500' },

  leadCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  timeBox: {
    width: 44,
    height: 44,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  timeText: { fontSize: 9, fontWeight: '500', color: '#fff' },
  leadInfo: { flex: 1 },
  leadName: { fontSize: 13, fontWeight: '500', color: '#000' },
  leadSub: { fontSize: 11, color: '#64748b', marginTop: 1 },
  statusPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: '#000',
    marginTop: 4,
  },
  statusPillText: {
    fontSize: 9,
    fontWeight: '500',
    textTransform: 'uppercase',
  },
  leadActions: { flexDirection: 'row', gap: 6 },
  actionBtn: {
    width: 32,
    height: 32,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  whatsappLogoChip: { backgroundColor: '#fff', borderRadius: 20, padding: 2 },
});
