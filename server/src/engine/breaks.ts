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

/** A break shorter than this moves the next programme to the following mark. */
export const MIN_BREAK_MS = 60_000;

/**
 * Plans the break that follows a programme ending at `t`:
 * start ident, ads, filler, "coming up next" bumper, end ident. Returns contiguous rows.
 * With alignment, ads fill most of the gap and the bumper stretches or shrinks (up to the channel's
 * bumper length) so the end ident finishes exactly on the mark.
 */
export function planBreak(t: number, cfg: BreakSettings, idents: Ident[], ads: EngineItem[], rng: Rng): NewScheduleRow[] {
  if (!cfg.enabled) return [];
  const pickIdent = () => (idents.length ? idents[randInt(rng, idents.length)] : null);
  const startIdent = cfg.identPosition === 'start' || cfg.identPosition === 'both' ? pickIdent() : null;
  const endIdent = cfg.identPosition === 'end' || cfg.identPosition === 'both' ? pickIdent() : null;
  const maxBumperMs = Math.max(0, cfg.bumperSeconds) * 1000;
  const identsMs = (startIdent?.durationMs ?? 0) + (endIdent?.durationMs ?? 0);

  let chosen: EngineItem[] = [];
  let leftover = 0;
  let bumperMs = maxBumperMs;
  const pool = shuffle(ads.filter((a) => a.runtimeMs > 0), rng);
  if (cfg.alignment > 0) {
    const mark = nextMark(t + Math.max(MIN_BREAK_MS, identsMs), cfg.alignment);
    let remaining = mark - t - identsMs;
    for (const ad of pool) {
      if (ad.runtimeMs <= remaining) {
        chosen.push(ad);
        remaining -= ad.runtimeMs;
      }
    }
    // The bumper takes what the ads leave, up to its length; anything more is filler.
    bumperMs = Math.min(remaining, maxBumperMs);
    leftover = remaining - bumperMs;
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

  if (bumperMs > 0) push(row('bumper', cur, bumperMs, { title: 'Coming up next' }));
  if (endIdent) push(identRow(endIdent));
  return rows;
}
