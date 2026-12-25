const BASE_CATEGORIES: Record<string, string[]> = {
  'New Lead': ['PENDING CONTACT', '1', '2', '3', 'COMPLETED'],
  'Discussion/Requirement': [
    'DISCUSSION',
    'DISCUSSION 1',
    'DISCUSSION 2',
    'DISCUSSION 3',
    'DISCUSSION COMPLETED',
  ],
  Quotation: [
    'QUOTATION',
    'QUOTATION 1',
    'QUOTATION 2',
    'QUOTATION 3',
    'QUOTATION COMPLETED',
  ],
  'Visit Scheduled': ['VISIT SCHEDULED'],
  Visited: ['VISITED'],
  Client: ['WON'],
  Dropped: ['DROP'],
};

// Mirrors backend/utils/leadStatuses.js EXTENDABLE_CATEGORIES and the web's
// statusConstants.ts — the only categories tenants can insert custom stages
// into.
const EXTENDABLE_CATEGORIES: Record<string, { insertBefore: string }> = {
  'New Lead': { insertBefore: 'COMPLETED' },
  'Discussion/Requirement': { insertBefore: 'DISCUSSION COMPLETED' },
  Quotation: { insertBefore: 'QUOTATION COMPLETED' },
};

const BASE_ORDER = [
  'New Lead',
  'Discussion/Requirement',
  'Quotation',
  'Visit Scheduled',
  'Visited',
  'Client',
  'Dropped',
];
// Live binding: gains the tenant's own groups (after Quotation) and loses fully removed ones.
export let categoryOrder: string[] = [...BASE_ORDER];

export interface CustomLeadStatus {
  value: string;
  category: string;
  label: string;
  colorKey: string;
  order?: number;
  role?: string;
  requireRemarks?: boolean;
  requireFollowUp?: boolean;
  autoFollowUpDays?: number;
}

type StatusColor = { bg: string; text: string; border: string };

// Mutable module bindings (mirrors the web version) so every screen that
// already imported `categories`/`ALL_STATUSES` picks up tenant custom
// statuses as soon as setCustomLeadStatuses() runs after login/settings
// fetch — no prop drilling needed.
export let categories: Record<string, string[]> = { ...BASE_CATEGORIES };
export let ALL_STATUSES: string[] = Object.values(categories).flat();

let customStatusMeta: Record<string, CustomLeadStatus> = {};
let customCategoryNames: string[] = [];
let hiddenStatusList: string[] = [];
export function getCustomLeadCategories() {
  return customCategoryNames;
}
let statusOverrides: Record<string, { label?: string; color?: string }> = {};

// Tenant setting: ask for a HOT / WARM / COLD tag when a lead moves into Discussion.
let contactTagsOn = true;
export function setContactTagsEnabled(v: boolean | null | undefined) {
  contactTagsOn = v !== false;
}
export function contactTagsEnabled() {
  return contactTagsOn;
}

// Tenant quick-pick lists for the status-update form.
export const DEFAULT_LOST_REASONS = [
  'Price too high',
  'Chose a competitor',
  'No budget / loan not approved',
  'Postponed the decision',
  "Machine didn't fit (features / capacity)",
  'Delivery time too long',
  'Not responding',
  'Not a genuine enquiry',
  'Other',
];
let lostReasonList: string[] = [];
let remarkPresetList: string[] = [];
export function setLeadQuickPicks(
  s: { lostReasonOptions?: string[]; remarkPresets?: string[] } | null | undefined,
) {
  lostReasonList = Array.isArray(s?.lostReasonOptions) ? s!.lostReasonOptions! : [];
  remarkPresetList = Array.isArray(s?.remarkPresets) ? s!.remarkPresets! : [];
}
export function getLostReasons() {
  return lostReasonList.length ? lostReasonList : DEFAULT_LOST_REASONS;
}
export function getRemarkPresets() {
  return remarkPresetList;
}

// Tenant setting: custom hex colour per contact tag (HOT / WARM / COLD).
export const DEFAULT_TAG_COLORS: Record<string, string> = {
  HOT: '#ef4444',
  WARM: '#FFDE00',
  COLD: '#024BAB',
};
let tagColors: Record<string, string> = {};
export function setContactTagColors(v: Record<string, string> | null | undefined) {
  tagColors = v || {};
}
export function getContactTagColors() {
  return { ...DEFAULT_TAG_COLORS, ...Object.fromEntries(Object.entries(tagColors).filter(([, c]) => !!c)) };
}
export function getContactTagStyle(tag?: string | null) {
  const bg = (tag && getContactTagColors()[tag]) || '#94a3b8';
  const n = parseInt(bg.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return { bg, text: lum > 0.6 ? '#000' : '#fff' };
}

// Same rules as the web's computeCategories: custom stages, the tenant's own groups, removed default stages.
export function setCustomLeadStatuses(
  list: CustomLeadStatus[] | null | undefined,
  customCategories?: string[] | null,
  hidden?: string[] | null,
) {
  if (customCategories) customCategoryNames = customCategories;
  if (hidden) hiddenStatusList = hidden;
  const items = Array.isArray(list) ? list : [];
  const meta: typeof customStatusMeta = {};
  const merged: Record<string, string[]> = {};
  const stagesOf = (cat: string) =>
    items
      .filter(s => s.category === cat)
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .map(s => {
        meta[s.value] = s;
        return s.value;
      });

  for (const [cat, base] of Object.entries(BASE_CATEGORIES)) {
    const kept = base.filter(v => !hiddenStatusList.includes(v));
    const info = EXTENDABLE_CATEGORIES[cat];
    const extras = info ? stagesOf(cat) : [];
    const idx = info ? kept.indexOf(info.insertBefore) : -1;
    const all =
      idx === -1 ? [...kept, ...extras] : [...kept.slice(0, idx), ...extras, ...kept.slice(idx)];
    if (all.length) merged[cat] = all;
    if (cat === 'Quotation') for (const name of customCategoryNames) merged[name] = stagesOf(name);
  }

  customStatusMeta = meta;
  categories = merged;
  categoryOrder = Object.keys(merged);
  ALL_STATUSES = Object.values(merged).flat();
}

/** What the status form asks for on this stage (set per custom stage in Settings). */
export function getStageRules(status: string) {
  const c = customStatusMeta[status];
  return {
    remarks: c?.requireRemarks !== false,
    followUp: c?.requireFollowUp !== false,
    followUpDays: c?.autoFollowUpDays || 0,
  };
}

export function setStatusOverrides(
  map: Record<string, { label?: string; color?: string }> | null | undefined,
) {
  statusOverrides = map || {};
}

export function isCustomLeadStatus(status: string | null | undefined) {
  return !!status && !!customStatusMeta[status];
}

export function getCustomLeadStatusMeta() {
  return customStatusMeta;
}

export const getCategoryByStatus = (status: string): string => {
  for (const [cat, items] of Object.entries(categories)) {
    if (items.includes(status)) return cat;
  }
  // A lead still sitting in a removed stage stays under that stage's own group when it exists.
  const base = Object.keys(BASE_CATEGORIES).find(cat => BASE_CATEGORIES[cat].includes(status));
  return base && categories[base] ? base : Object.keys(categories)[0] || 'New Lead';
};

export const statusColors: Record<string, StatusColor> = {
  'PENDING CONTACT': { bg: '#e2e8f0', text: '#0f172a', border: '#94a3b8' },
  '1': { bg: '#fdba74', text: '#0f172a', border: '#f97316' },
  '2': { bg: '#fdba74', text: '#0f172a', border: '#f97316' },
  '3': { bg: '#fca5a5', text: '#0f172a', border: '#ef4444' },
  COMPLETED: { bg: '#fb923c', text: '#0f172a', border: '#ea580c' },
  DISCUSSION: { bg: '#60a5fa', text: '#fff', border: '#2563eb' },
  'DISCUSSION 1': { bg: '#93c5fd', text: '#0f172a', border: '#3b82f6' },
  'DISCUSSION 2': { bg: '#bfdbfe', text: '#0f172a', border: '#60a5fa' },
  'DISCUSSION 3': { bg: '#dbeafe', text: '#0f172a', border: '#93c5fd' },
  'DISCUSSION COMPLETED': { bg: '#3b82f6', text: '#fff', border: '#1d4ed8' },
  QUOTATION: { bg: '#c084fc', text: '#fff', border: '#9333ea' },
  'QUOTATION 1': { bg: '#d8b4fe', text: '#0f172a', border: '#a855f7' },
  'QUOTATION 2': { bg: '#ede9fe', text: '#0f172a', border: '#c084fc' },
  'QUOTATION 3': { bg: '#f3e8ff', text: '#0f172a', border: '#d8b4fe' },
  'QUOTATION COMPLETED': { bg: '#a855f7', text: '#fff', border: '#7e22ce' },
  'VISIT SCHEDULED': { bg: '#22d3ee', text: '#0f172a', border: '#0891b2' },
  VISITED: { bg: '#2dd4bf', text: '#0f172a', border: '#0d9488' },
  WON: { bg: '#34d399', text: '#0f172a', border: '#059669' },
  DROP: { bg: '#ef4444', text: '#fff', border: '#b91c1c' },
};

// name -> hex triple. Keys (lowercase) mirror the web's COLOR_PRESETS names
// so a colorKey picked in Settings on either platform renders consistently
// on both, without the DB storing platform-specific styling.
export const COLOR_PRESETS: { name: string; colors: StatusColor }[] = [
  {
    name: 'slate',
    colors: { bg: '#e2e8f0', text: '#0f172a', border: '#94a3b8' },
  },
  {
    name: 'orange',
    colors: { bg: '#fdba74', text: '#0f172a', border: '#f97316' },
  },
  {
    name: 'red',
    colors: { bg: '#fca5a5', text: '#0f172a', border: '#ef4444' },
  },
  {
    name: 'blue',
    colors: { bg: '#93c5fd', text: '#0f172a', border: '#3b82f6' },
  },
  {
    name: 'purple',
    colors: { bg: '#d8b4fe', text: '#0f172a', border: '#a855f7' },
  },
  {
    name: 'cyan',
    colors: { bg: '#67e8f9', text: '#0f172a', border: '#0891b2' },
  },
  {
    name: 'teal',
    colors: { bg: '#5eead4', text: '#0f172a', border: '#0d9488' },
  },
  {
    name: 'emerald',
    colors: { bg: '#6ee7b7', text: '#0f172a', border: '#059669' },
  },
  {
    name: 'pink',
    colors: { bg: '#f9a8d4', text: '#0f172a', border: '#db2777' },
  },
  {
    name: 'zinc',
    colors: { bg: '#d4d4d8', text: '#0f172a', border: '#71717a' },
  },
];

const COLOR_PRESET_BY_KEY: Record<string, StatusColor> = Object.fromEntries(
  COLOR_PRESETS.map(p => [p.name, p.colors]),
);

const FALLBACK_COLOR: StatusColor = {
  bg: '#e2e8f0',
  text: '#0f172a',
  border: '#94a3b8',
};

export function getStatusLabel(status: string | null | undefined): string {
  if (!status) return status || '';
  if (customStatusMeta[status]) return customStatusMeta[status].label;
  return statusOverrides[status]?.label?.trim() || status;
}

export function getStatusColor(status: string | null | undefined): StatusColor {
  if (!status) return FALLBACK_COLOR;
  if (customStatusMeta[status]) {
    return (
      COLOR_PRESET_BY_KEY[customStatusMeta[status].colorKey] || FALLBACK_COLOR
    );
  }
  // Note: base-status recolor overrides (Settings → Lead Statuses) are
  // stored as web Tailwind classes and aren't renderable on mobile — only
  // the label override applies here. Custom stages above use colorKey
  // (platform-neutral) so they render correctly on both.
  return statusColors[status] || FALLBACK_COLOR;
}

export const sourceColors: Record<string, { bg: string; text: string }> = {
  IndiaMART: { bg: '#a5b4fc', text: '#1e1b4b' },
  TradeIndia: { bg: '#86efac', text: '#14532d' },
  Justdial: { bg: '#fdba74', text: '#7c2d12' },
  Website: { bg: '#c084fc', text: '#fff' },
  Manual: { bg: '#cbd5e1', text: '#0f172a' },
  Facebook: { bg: '#3b82f6', text: '#fff' },
  Instagram: { bg: '#ec4899', text: '#fff' },
  Meta: { bg: '#1d4ed8', text: '#fff' },
  'Google Ads': { bg: '#4285F4', text: '#fff' },
};

export const ALL_SOURCES = Object.keys(sourceColors);
