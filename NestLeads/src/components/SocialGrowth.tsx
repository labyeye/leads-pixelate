import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from './Icon';
import { SourceLogo } from './SourceBadge';
import { socialAPI } from '../services/api';

type Month = {
  month: string; // YYYY-MM
  followers: number | null;
  gained: number | null; // null = nothing recorded that month
  posts: number;
  engagement: number;
  reach: number;
};
type GrowthAccount = {
  _id: string;
  platform: string;
  accountName: string;
  profilePicture: string;
  months: Month[];
};

const PRIMARY = '#024BAB';
const RED = '#dc2626';
const CHART_H = 110;

const METRICS = [
  { key: 'gained', label: 'New followers' },
  { key: 'followers', label: 'Total followers' },
  { key: 'engagement', label: 'Engagement' },
  { key: 'reach', label: 'Reach' },
  { key: 'posts', label: 'Posts' },
] as const;
type Metric = (typeof METRICS)[number]['key'];

const GROUPS = [
  { platform: 'instagram', label: 'INSTAGRAM' },
  { platform: 'facebook', label: 'FACEBOOK PAGES' },
  { platform: 'linkedin', label: 'LINKEDIN' },
  { platform: 'youtube', label: 'YOUTUBE' },
];

// Platforms without a bundled logo.
const MARKS: Record<string, { bg: string; text: string }> = {
  linkedin: { bg: '#0A66C2', text: 'in' },
  youtube: { bg: '#FF0000', text: '▶' },
};

const NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m: string) => NAMES[Number(m.slice(5, 7)) - 1];

function short(n: number) {
  const a = Math.abs(n);
  const f = (v: number, unit: string) => `${+(n / v).toFixed(1)}${unit}`;
  if (a >= 1e7) return f(1e7, 'Cr');
  if (a >= 1e5) return f(1e5, 'L');
  if (a >= 1e3) return f(1e3, 'K');
  return String(n);
}
const signed = (n: number | null) => (n === null ? '—' : `${n > 0 ? '+' : ''}${short(n)}`);

/** One bar per month with its value written on it; losses hang below the line in red. */
function MonthBars({ months, metric }: { months: Month[]; metric: Metric }) {
  const values = months.map(m => m[metric]);
  if (values.every(v => v === null))
    return <Text style={s.empty}>No follower history for this account yet.</Text>;
  const max = Math.max(...values.map(v => v ?? 0), 0);
  const min = Math.min(...values.map(v => v ?? 0), 0);
  const span = Math.max(max - min, 1);
  const up = (max / span) * CHART_H;
  const down = CHART_H - up;
  return (
    <View style={s.bars}>
      {months.map((m, i) => {
        const v = values[i];
        const h = v ? Math.max((Math.abs(v) / span) * CHART_H, 2) : 0;
        const label = (
          <Text style={s.barValue} numberOfLines={1} adjustsFontSizeToFit>
            {v === null ? '–' : metric === 'gained' ? signed(v) : short(v)}
          </Text>
        );
        const neg = (v ?? 0) < 0;
        return (
          <View key={m.month} style={s.barCol}>
            <View style={[s.barUp, { height: up + 16 }]}>
              {!neg && label}
              {!neg && <View style={[s.bar, { height: h, backgroundColor: PRIMARY }]} />}
            </View>
            <View style={s.zero} />
            <View style={{ height: min < 0 ? down + 16 : 0, alignSelf: 'stretch', alignItems: 'center' }}>
              {neg && <View style={[s.bar, { height: h, backgroundColor: RED }]} />}
              {neg && label}
            </View>
            <Text style={s.barMonth}>{monthName(m.month)}</Text>
          </View>
        );
      })}
    </View>
  );
}

function Avatar({ account }: { account: GrowthAccount }) {
  const [failed, setFailed] = useState(false);
  return (
    <View>
      {account.profilePicture && !failed ? (
        <Image
          source={{ uri: account.profilePicture }}
          style={s.avatar}
          onError={() => setFailed(true)}
        />
      ) : (
        <View style={[s.avatar, s.avatarEmpty]}>
          <Text style={s.avatarText}>
            {account.accountName.replace(/^@/, '').charAt(0).toUpperCase()}
          </Text>
        </View>
      )}
      {MARKS[account.platform] ? (
        <View style={[s.badge, s.mark, { backgroundColor: MARKS[account.platform].bg }]}>
          <Text style={s.markText}>{MARKS[account.platform].text}</Text>
        </View>
      ) : (
        <View style={s.badge}>
          <SourceLogo
            source={account.platform === 'instagram' ? 'Instagram' : 'Facebook'}
            size={18}
          />
        </View>
      )}
    </View>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity
      style={[s.chip, on && s.chipOn]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
    >
      <Text style={[s.chipText, on && { color: '#fff' }]}>{label}</Text>
    </TouchableOpacity>
  );
}

/** Monthly growth for all accounts, then every linked account; tap one for its own chart. */
export default function SocialGrowth({
  refreshKey,
  onManage,
}: {
  refreshKey: unknown;
  onManage: () => void;
}) {
  const [count, setCount] = useState<6 | 12>(6);
  const [metric, setMetric] = useState<Metric>('gained');
  const [openId, setOpenId] = useState<string | null>(null);
  const [data, setData] = useState<{ total: Month[]; accounts: GrowthAccount[] } | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    let live = true;
    socialAPI
      .getGrowth(count)
      .then(r => {
        if (!live) return;
        setData(r.data);
        setError('');
      })
      .catch((e: any) => live && setError(e.message || 'Failed to load'));
    return () => {
      live = false;
    };
  }, [count]);
  useEffect(load, [load, refreshKey]);

  if (error)
    return (
      <View style={s.panel}>
        <Text style={s.title}>MONTHLY GROWTH</Text>
        <Text style={s.empty}>Couldn't load growth: {error}</Text>
        <Chip label="Try again" on={false} onPress={load} />
      </View>
    );
  if (!data)
    return (
      <View style={s.panel}>
        <ActivityIndicator style={{ marginVertical: 40 }} color={PRIMARY} />
      </View>
    );

  return (
    <View style={{ gap: 12 }}>
      <View style={s.panel}>
        <View style={s.head}>
          <Text style={s.title}>MONTHLY GROWTH</Text>
          <View style={s.chips}>
            <Chip label="6M" on={count === 6} onPress={() => setCount(6)} />
            <Chip label="12M" on={count === 12} onPress={() => setCount(12)} />
          </View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {METRICS.map(m => (
            <Chip key={m.key} label={m.label} on={metric === m.key} onPress={() => setMetric(m.key)} />
          ))}
        </ScrollView>
        <MonthBars months={data.total} metric={metric} />
      </View>

      <View style={s.panel}>
        <View style={s.head}>
          <Text style={s.title}>CONNECTED ACCOUNTS · {data.accounts.length}</Text>
          <TouchableOpacity onPress={onManage} hitSlop={8}>
            <Text style={s.manage}>Manage</Text>
          </TouchableOpacity>
        </View>
        {data.accounts.length === 0 && (
          <Text style={s.empty}>No accounts linked yet. Tap Manage to fetch them.</Text>
        )}
        {GROUPS.map(g => {
          const items = data.accounts.filter(a => a.platform === g.platform);
          if (!items.length) return null;
          return (
            <View key={g.platform}>
              <Text style={s.group}>
                {g.label} · {items.length}
              </Text>
              {items.map(a => {
                const now = a.months[a.months.length - 1];
                const open = openId === a._id;
                return (
                  <View key={a._id} style={s.account}>
                    <TouchableOpacity
                      style={s.accountRow}
                      onPress={() => setOpenId(open ? null : a._id)}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: open }}
                    >
                      <Avatar account={a} />
                      <View style={{ flex: 1 }}>
                        <Text style={s.name} numberOfLines={1}>
                          {a.accountName}
                        </Text>
                        <Text style={s.sub}>
                          {now.followers === null
                            ? 'Followers not tracked'
                            : `${now.followers.toLocaleString('en-IN')} followers`}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text
                          style={[
                            s.gain,
                            (now.gained ?? 0) > 0 && { color: '#15803d' },
                            (now.gained ?? 0) < 0 && { color: RED },
                          ]}
                        >
                          {signed(now.gained)}
                        </Text>
                        <Text style={s.sub}>this month</Text>
                      </View>
                      <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color="#64748b" />
                    </TouchableOpacity>
                    {open && (
                      <View style={{ paddingBottom: 12 }}>
                        <Text style={s.sub}>{METRICS.find(m => m.key === metric)!.label} per month</Text>
                        <MonthBars months={a.months} metric={metric} />
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  panel: {
    backgroundColor: '#fff',
    borderWidth: 2,
    borderRadius: 8,
    borderRightWidth: 5,
    borderBottomWidth: 5,
    borderColor: '#000',
    padding: 14,
    gap: 10,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 11, fontWeight: '500', color: '#000', letterSpacing: 1 },
  manage: { fontSize: 12, fontWeight: '500', color: PRIMARY },
  chips: { flexDirection: 'row', gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 2,
    borderRadius: 6,
    borderColor: '#000',
    backgroundColor: '#fff',
    alignSelf: 'flex-start',
  },
  chipOn: { backgroundColor: PRIMARY },
  chipText: { fontSize: 11, fontWeight: '500', color: '#000' },
  empty: { fontSize: 12, color: '#64748b', fontWeight: '500', paddingVertical: 12 },
  bars: { flexDirection: 'row', marginTop: 6 },
  barCol: { flex: 1, alignItems: 'center' },
  barUp: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'flex-end' },
  bar: { width: '60%', maxWidth: 26 },
  barValue: { fontSize: 9, fontWeight: '500', color: '#000', height: 14 },
  zero: { alignSelf: 'stretch', height: 1, backgroundColor: '#000' },
  barMonth: { fontSize: 10, color: '#64748b', marginTop: 4 },
  group: { fontSize: 10, fontWeight: '500', color: '#64748b', letterSpacing: 1, marginTop: 4 },
  account: { borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  avatar: { width: 42, height: 42, borderRadius: 21, borderWidth: 1.5, borderColor: '#000' },
  avatarEmpty: { backgroundColor: '#f1f5f9', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '500', color: '#000' },
  badge: { position: 'absolute', right: -4, bottom: -4 },
  mark: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  markText: { fontSize: 9, fontWeight: '700', color: '#fff' },
  name: { fontSize: 14, fontWeight: '500', color: '#000' },
  sub: { fontSize: 11, color: '#64748b' },
  gain: { fontSize: 14, fontWeight: '500', color: '#000' },
});
