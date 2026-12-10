import type { TaskItem } from "@/services/api";

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Fixed-date national holidays only (movable festivals change every year, so they are not guessed).
export const HOLIDAYS: Record<string, string> = {
  "01-01": "New Year's Day",
  "01-26": "Republic Day",
  "05-01": "Labour Day",
  "08-15": "Independence Day",
  "10-02": "Gandhi Jayanti",
  "12-25": "Christmas",
};

export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const holidayOf = (d: Date) => HOLIDAYS[dayKey(d).slice(5)];

/** 6 weeks (42 days) starting on the Sunday on/before the 1st, so the grid never changes height. */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - first.getDay());
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

export const monthRange = (year: number, month: number) => {
  const g = monthGrid(year, month);
  return { from: g[0].toISOString(), to: new Date(g[41].getFullYear(), g[41].getMonth(), g[41].getDate() + 1).toISOString() };
};

export function groupByDay(tasks: TaskItem[]): Map<string, TaskItem[]> {
  const m = new Map<string, TaskItem[]>();
  for (const t of tasks) {
    if (!t.dueDate) continue;
    const k = dayKey(new Date(t.dueDate));
    m.set(k, [...(m.get(k) || []), t]);
  }
  return m;
}
