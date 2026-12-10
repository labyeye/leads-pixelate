// Shared task constants and calendar helpers for the mobile app (mirrors the web components/tasks files).
export const STATUSES = [
  { key: 'todo', label: 'To Do', color: '#64748b' },
  { key: 'in_progress', label: 'In Progress', color: '#024BAB' },
  { key: 'review', label: 'In Review', color: '#f59e0b' },
  { key: 'done', label: 'Done', color: '#16a34a' },
];
export const PRIORITIES = [
  { key: 'low', label: 'Low', color: '#64748b' },
  { key: 'medium', label: 'Medium', color: '#024BAB' },
  { key: 'high', label: 'High', color: '#f59e0b' },
  { key: 'urgent', label: 'Urgent', color: '#dc2626' },
];
export const statusOf = (k: string) => STATUSES.find(s => s.key === k) || STATUSES[0];
export const priorityOf = (k: string) => PRIORITIES.find(p => p.key === k) || PRIORITIES[1];

export const isOverdue = (t: any) => !!t.dueDate && t.status !== 'done' && new Date(t.dueDate) < new Date();
export const fmtDue = (d?: string | null) =>
  d
    ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : 'No due date';

export const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
// Fixed-date national holidays only; movable festivals are not guessed.
export const HOLIDAYS: Record<string, string> = {
  '01-01': "New Year's Day",
  '01-26': 'Republic Day',
  '05-01': 'Labour Day',
  '08-15': 'Independence Day',
  '10-02': 'Gandhi Jayanti',
  '12-25': 'Christmas',
};
const p2 = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const holidayOf = (d: Date) => HOLIDAYS[dayKey(d).slice(5)];

/** 6 weeks starting on the Sunday on/before the 1st, so the grid height never jumps. */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - first.getDay() + i));
}
export function monthRange(year: number, month: number) {
  const g = monthGrid(year, month);
  return {
    from: g[0].toISOString(),
    to: new Date(g[41].getFullYear(), g[41].getMonth(), g[41].getDate() + 1).toISOString(),
  };
}
export function groupByDay(tasks: any[]): Map<string, any[]> {
  const m = new Map<string, any[]>();
  for (const t of tasks) {
    if (!t.dueDate) continue;
    const k = dayKey(new Date(t.dueDate));
    m.set(k, [...(m.get(k) || []), t]);
  }
  return m;
}
