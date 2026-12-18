import type { ChannelConfig, Marathon, Repeat, TimeSlot } from '@skiibox/shared';
import { DAY, MIN, type LocalDate, type Tz } from './time.js';

export interface Interval {
  start: number;
  end: number;
}

export type ChannelEvent =
  | { type: 'slot'; key: string; start: number; end: number | null; hard: boolean; slot: TimeSlot }
  | { type: 'marathon'; key: string; start: number; hard: true; marathon: Marathon };

export interface SwapWindow extends Interval {
  pool: string;
}

export interface Plan {
  /** Off-air time: offline blocks plus time outside the channel's hours. Sorted, merged. */
  offline: Interval[];
  swaps: SwapWindow[];
  /** Time slots and marathons, by start time. */
  events: ChannelEvent[];
}

export const poolKey = {
  slot: (id: string) => `slot:${id}`,
  marathon: (id: string) => `marathon:${id}`,
  swap: (id: string) => `swap:${id}`,
};

function sameDay(a: LocalDate, b: LocalDate) {
  return a.y === b.y && a.m === b.m && a.d === b.d;
}

/** Does a repeat rule fall on this local date? */
export function repeatsOn(r: Repeat, date: LocalDate, tz: Tz): boolean {
  switch (r.every) {
    case 'day':
      return true;
    case 'week':
      return date.weekday === (r.weekday ?? 0);
    case 'fortnight': {
      if (!r.anchor) return date.weekday === (r.weekday ?? 0);
      const [y, m, d] = r.anchor.split('-').map(Number);
      const days = Math.round((Date.UTC(date.y, date.m - 1, date.d) - Date.UTC(y, m - 1, d)) / DAY);
      return days % 14 === 0;
    }
    case 'month': {
      if (r.monthMode !== 'weekday') {
        // "The 31st" in a shorter month falls on its last day.
        const last = new Date(Date.UTC(date.y, date.m, 0)).getUTCDate();
        return date.d === Math.min(r.day ?? 1, last);
      }
      if (date.weekday !== (r.weekday ?? 0)) return false;
      const nth = r.nth ?? 1;
      if (nth >= 5) return tz.addDays(date, 7).m !== date.m; // last one in the month
      return Math.ceil(date.d / 7) === nth;
    }
  }
}

function merge(list: Interval[]): Interval[] {
  const sorted = list.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

/** Works out the channel's fixed events and windows between `from` and `to`. */
export function planChannel(cfg: ChannelConfig, tz: Tz, from: number, to: number): Plan {
  const offline: Interval[] = [];
  const onAir: Interval[] = [];
  const swaps: SwapWindow[] = [];
  const events: ChannelEvent[] = [];

  const first = tz.addDays(tz.date(from), -1);
  const last = tz.date(to + DAY);
  for (let date = first; ; date = tz.addDays(date, 1)) {
    for (const b of cfg.blocks) {
      if (b.day !== date.weekday) continue;
      const start = tz.at(date, b.start);
      const end = tz.at(date, b.start + b.duration);
      if (b.kind === 'offline') offline.push({ start, end });
      else swaps.push({ start, end, pool: poolKey.swap(b.id) });
    }
    if (cfg.hours) {
      const h = cfg.hours;
      onAir.push({ start: tz.at(date, h.start), end: tz.at(date, h.end > h.start ? h.end : h.end + 1440) });
    }
    for (const s of cfg.timeSlots) {
      if (!s.days.includes(date.weekday)) continue;
      const start = tz.at(date, s.time);
      if (start < from) continue;
      const end = s.end === 'natural' ? null : tz.at(date, s.end > s.time ? s.end : s.end + 1440);
      events.push({ type: 'slot', key: `${poolKey.slot(s.id)}@${start}`, start, end, hard: s.start === 'hard', slot: s });
    }
    for (const m of cfg.marathons) {
      if (!repeatsOn(m.repeat, date, tz)) continue;
      const start = tz.at(date, m.time);
      if (start < from) continue;
      events.push({ type: 'marathon', key: `${poolKey.marathon(m.id)}@${start}`, start, hard: true, marathon: m });
    }
    if (sameDay(date, last)) break;
  }

  if (cfg.hours) {
    // Off air is everything between the on-air windows.
    const air = merge(onAir);
    let cursor = tz.at(first, 0);
    for (const a of air) {
      if (a.start > cursor) offline.push({ start: cursor, end: a.start });
      cursor = Math.max(cursor, a.end);
    }
    offline.push({ start: cursor, end: tz.at(tz.addDays(last, 1), 0) });
  }

  events.sort((a, b) => a.start - b.start);
  return { offline: merge(offline), swaps: swaps.sort((a, b) => a.start - b.start), events };
}

export { MIN };
