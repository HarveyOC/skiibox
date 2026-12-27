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

/**
 * Where to pause a film for `count` ad breaks: the chapter starts nearest to even spacing, so one break
 * goes near the middle and two near the thirds. A break with no chapter within half a spacing of its
 * place is left out, so a film without usable chapters plays straight through.
 */
export function filmBreakPoints(runtimeMs: number, chapters: number[], count: number): number[] {
  const spacing = runtimeMs / (count + 1);
  const points: number[] = [];
  for (let i = 1; i <= count; i++) {
    const ideal = i * spacing;
    let best: number | null = null;
    for (const c of chapters)
      if (Math.abs(c - ideal) < spacing / 2 && (best === null || Math.abs(c - ideal) < Math.abs(best - ideal))) best = c;
    if (best !== null) points.push(best);
  }
  return points;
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
 * With alignment, ads fill most of the gap and the bumper stretches or shrinks (between the channel's
 * shortest and longest bumper) so the end ident finishes exactly on the mark.
 */
/**
 * Ads in play order, like a shuffled deck: what's left of this round first, then a fresh shuffle for the
 * next round. `settle` records what was used and keeps the rest for the next break.
 */
function adOrder(ads: EngineItem[], deck: { ids: string[] }, rng: Rng) {
  const byId = new Map(ads.filter((a) => a.runtimeMs > 0).map((a) => [a.id, a]));
  let current = deck.ids.map((id) => byId.get(id)).filter((a): a is EngineItem => !!a);
  if (!current.length) current = shuffle([...byId.values()], rng);
  const next = shuffle([...byId.values()], rng);
  return {
    candidates: [...current, ...next],
    settle(chosen: EngineItem[]) {
      const inCurrent = new Set(current.map((a) => a.id));
      const used = new Set(chosen.map((a) => a.id));
      // Ads taken from the next round: chosen ones this round didn't hold.
      const usedNext = new Set(chosen.filter((a) => !inCurrent.has(a.id)).map((a) => a.id));
      // Take each chosen ad off once, so a copy queued for the next round stays.
      const rest: string[] = [];
      for (const a of current) {
        if (used.has(a.id)) used.delete(a.id);
        else rest.push(a.id);
      }
      // Only start the next round once this one is used up (or an ad from it was needed).
      deck.ids = usedNext.size || !rest.length ? [...rest, ...next.filter((a) => !usedNext.has(a.id)).map((a) => a.id)] : rest;
    },
  };
}

export function planBreak(t: number, cfg: BreakSettings, idents: Ident[], ads: EngineItem[], rng: Rng, deck: { ids: string[] } = { ids: [] }): NewScheduleRow[] {
  if (!cfg.enabled) return [];
  const pickIdent = () => (idents.length ? idents[randInt(rng, idents.length)] : null);
  const startIdent = cfg.identPosition === 'start' || cfg.identPosition === 'both' ? pickIdent() : null;
  const endIdent = cfg.identPosition === 'end' || cfg.identPosition === 'both' ? pickIdent() : null;
  const maxBumperMs = Math.max(0, cfg.bumperSeconds) * 1000;
  const minBumperMs = Math.min(maxBumperMs, Math.max(0, cfg.bumperMinSeconds ?? 0) * 1000);
  const identsMs = (startIdent?.durationMs ?? 0) + (endIdent?.durationMs ?? 0);

  let chosen: EngineItem[] = [];
  let leftover = 0;
  let bumperMs = maxBumperMs;
  const order = adOrder(ads, deck, rng);
  const pool = order.candidates;
  if (cfg.alignment > 0) {
    // Leave room for the shortest bumper before filling with ads.
    const mark = nextMark(t + Math.max(MIN_BREAK_MS, identsMs + minBumperMs), cfg.alignment);
    let remaining = mark - t - identsMs - minBumperMs;
    const taken = new Set<string>();
    for (const ad of pool) {
      if (!taken.has(ad.id) && ad.runtimeMs <= remaining) {
        taken.add(ad.id);
        chosen.push(ad);
        remaining -= ad.runtimeMs;
      }
    }
    // The bumper takes what the ads leave, between its shortest and longest; anything more is filler.
    bumperMs = minBumperMs + Math.min(remaining, maxBumperMs - minBumperMs);
    leftover = mark - t - identsMs - chosen.reduce((a, ad) => a + ad.runtimeMs, 0) - bumperMs;
  } else {
    const want = Math.min(10, Math.max(1, cfg.adsPerBreak));
    for (const ad of pool) if (chosen.length < want && !chosen.some((c) => c.id === ad.id)) chosen.push(ad);
  }
  order.settle(chosen);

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
