import type { HoursWindow } from '@skiibox/shared';

export const MIN = 60_000;
export const DAY = 24 * 60 * MIN;

export interface LocalDate {
  y: number;
  m: number; // 1–12
  d: number;
  weekday: number; // 0 = Sunday
}

/** Local-time helpers for one time zone. */
export interface Tz {
  /** "2026-12-14" for a timestamp. */
  dayKey(t: number): string;
  date(t: number): LocalDate;
  /** Minutes after local midnight. */
  minutes(t: number): number;
  /** Timestamp of a local date plus minutes (minutes may pass 1440). */
  at(date: LocalDate, minutes: number): number;
  /** The local date `n` days after `date`. */
  addDays(date: LocalDate, n: number): LocalDate;
}

export function tzFor(timeZone: string): Tz {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = (t: number) => {
    const p: Record<string, number> = {};
    for (const x of fmt.formatToParts(t)) if (x.type !== 'literal') p[x.type] = Number(x.value);
    return p as { year: number; month: number; day: number; hour: number; minute: number; second: number };
  };
  /** Local wall clock minus UTC, in ms. */
  const offset = (t: number) => {
    const p = parts(t);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
  };
  const date = (t: number): LocalDate => {
    const p = parts(t);
    return { y: p.year, m: p.month, d: p.day, weekday: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() };
  };
  return {
    dayKey: (t) => {
      const p = parts(t);
      return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    },
    date,
    minutes: (t) => {
      const p = parts(t);
      return p.hour * 60 + p.minute + p.second / 60;
    },
    at: (dt, minutes) => {
      const guess = Date.UTC(dt.y, dt.m - 1, dt.d) + minutes * MIN;
      const t = guess - offset(guess);
      return guess - offset(t);
    },
    addDays: (dt, n) => {
      const u = new Date(Date.UTC(dt.y, dt.m - 1, dt.d + n));
      return { y: u.getUTCFullYear(), m: u.getUTCMonth() + 1, d: u.getUTCDate(), weekday: u.getUTCDay() };
    },
  };
}

/** Whether a programme of `runtimeMs` starting at `t` fits inside a daily window. */
export function fitsWindow(tz: Tz, w: HoursWindow, t: number, runtimeMs: number): boolean {
  const m = tz.minutes(t);
  const len = runtimeMs / MIN;
  if (w.end > w.start) return m >= w.start && m + len <= w.end;
  // Overnight window, e.g. 22:00–06:00.
  if (m >= w.start) return m + len <= w.end + 1440;
  if (m < w.end) return m + len <= w.end;
  return false;
}

/** Day of the year on a fixed 365-day calendar, from "MM-DD". */
export function dayOfYear(mmdd: string): number {
  const [m, d] = mmdd.split('-').map(Number);
  return Math.floor((Date.UTC(2025, m - 1, d) - Date.UTC(2025, 0, 1)) / DAY);
}

/**
 * Seasonal weight factor for a date: 0 outside the range, easing in from 5% at the start date
 * to 100% halfway through, then back down by the end date.
 */
export function seasonalFactor(range: { from: string; to: string }, date: LocalDate): number {
  const from = dayOfYear(range.from);
  let to = dayOfYear(range.to);
  let day = dayOfYear(`${date.m}-${date.d}`);
  if (to < from) to += 365; // wraps the new year
  if (day < from) day += 365;
  if (day > to) return 0;
  const len = to - from;
  if (len === 0) return 1;
  const frac = (day - from) / len;
  return Math.max(0.05, 1 - Math.abs(2 * frac - 1));
}
