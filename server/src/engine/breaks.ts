import type { BreakSettings, Ident } from '@skiibox/shared';
import type { NewScheduleRow } from '../db.js';
import { randInt, shuffle } from './rng.js';
import type { EngineItem, Rng } from './types.js';

const MIN = 60_000;

/** Next alignment mark at or after t. Marks are on the UTC clock, which matches UK local minutes. */
export function nextMark(t: number, alignmentMin: number): number {
  const step = alignmentMin * MIN;
  return Math.ceil(t / step) * step;
}

function row(kind: NewScheduleRow['kind'], start: number, durationMs: number, extra: Partial<NewScheduleRow>): NewScheduleRow {
  return {
    kind,
    start,
    end: start + durationMs,
    jellyfinId: null,
    mediaFile: null,
    title: '',
    seriesName: null,
    season: null,
    episode: null,
    groupKey: null,
    state: null,
    ...extra,
  };
}

/**
 * Plans the break that follows a programme ending at `t`:
 * start ident, ads, filler, end ident, full-screen bumper. Returns contiguous rows.
 */
export function planBreak(t: number, cfg: BreakSettings, idents: Ident[], ads: EngineItem[], rng: Rng): NewScheduleRow[] {
  if (!cfg.enabled) return [];
  const pickIdent = () => (idents.length ? idents[randInt(rng, idents.length)] : null);
  const startIdent = cfg.identPosition === 'start' || cfg.identPosition === 'both' ? pickIdent() : null;
  const endIdent = cfg.identPosition === 'end' || cfg.identPosition === 'both' ? pickIdent() : null;
  const bumperMs = Math.max(0, cfg.bumperSeconds) * 1000;
  const fixed = (startIdent?.durationMs ?? 0) + (endIdent?.durationMs ?? 0) + bumperMs;

  let chosen: EngineItem[] = [];
  let leftover = 0;
  const pool = shuffle(ads.filter((a) => a.runtimeMs > 0), rng);
  if (cfg.alignment > 0) {
    const gap = nextMark(t + fixed, cfg.alignment) - t - fixed;
    let remaining = gap;
    for (const ad of pool) {
      if (ad.runtimeMs <= remaining) {
        chosen.push(ad);
        remaining -= ad.runtimeMs;
      }
    }
    leftover = remaining;
  } else {
    chosen = pool.slice(0, Math.min(10, Math.max(1, cfg.adsPerBreak)));
  }

  const rows: NewScheduleRow[] = [];
  let cur = t;
  const push = (r: NewScheduleRow) => {
    rows.push(r);
    cur = r.end;
  };
  const identRow = (i: Ident) => row('ident', cur, i.durationMs, { mediaFile: i.file, title: i.name });

  if (startIdent) push(identRow(startIdent));
  for (const ad of chosen) push(row('ad', cur, ad.runtimeMs, { jellyfinId: ad.id, title: ad.name }));

  // Filler: one ident if it fits, then a standby card for the rest.
  const fits = idents.filter((i) => i.durationMs > 0 && i.durationMs <= leftover);
  if (fits.length) {
    const pick = fits[randInt(rng, fits.length)];
    push(identRow(pick));
    leftover -= pick.durationMs;
  }
  if (leftover > 0) push(row('standby', cur, leftover, { title: 'Standby' }));

  if (endIdent) push(identRow(endIdent));
  if (bumperMs > 0) push(row('bumper', cur, bumperMs, { title: 'Coming up next' }));
  return rows;
}
