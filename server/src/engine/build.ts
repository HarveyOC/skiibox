import type { BreakSettings, ChannelConfig, Ident } from '@skiibox/shared';
import type { NewScheduleRow } from '../db.js';
import { planBreak } from './breaks.js';
import { Picker } from './picker.js';
import type { EngineItem, EngineState, Group, Rng } from './types.js';

export interface BuildInput {
  cfg: ChannelConfig;
  groups: Group[];
  ads: EngineItem[];
  idents: Ident[];
  state: EngineState;
  recent: Map<string, number>;
  from: number;
  until: number;
  rng: Rng;
  dayKey: (t: number) => string;
}

/** Generates contiguous schedule rows from `from` until at least `until`. */
export function buildSchedule(input: BuildInput): NewScheduleRow[] {
  const { cfg, groups, ads, idents, from, until, rng } = input;
  const picker = new Picker(cfg, groups, input.state, rng, input.recent, input.dayKey);
  if (picker.empty) return [];
  const breaks: BreakSettings = cfg.breaks;
  const rows: NewScheduleRow[] = [];
  let t = from;
  while (t < until) {
    const { item, group } = picker.next(t);
    rows.push({
      kind: 'programme',
      start: t,
      end: t + item.runtimeMs,
      jellyfinId: item.id,
      mediaFile: null,
      title: item.name,
      seriesName: item.seriesName,
      season: item.season,
      episode: item.episode,
      groupKey: group.key,
      state: structuredClone(picker.state),
    });
    t += item.runtimeMs;
    const brk = planBreak(t, breaks, idents, ads, rng);
    rows.push(...brk);
    if (brk.length) t = brk[brk.length - 1].end;
  }
  return rows;
}

/** Local calendar day for a timestamp, e.g. "2026-12-14". */
export function dayKeyFor(timeZone: string) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (t: number) => fmt.format(t);
}
