import { describe, expect, it } from 'vitest';
import type { ChannelConfig } from '@skiibox/shared';
import { buildSchedule } from '../src/engine/build.js';
import { tzFor } from '../src/engine/time.js';
import { DEFAULT_SCREEN } from '../src/themes.js';
import { filmBreakPoints, nextMark } from '../src/engine/breaks.js';
import { seeded } from '../src/engine/rng.js';
import { type BuildState, emptyBuildState, type EngineItem, type Group } from '../src/engine/types.js';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 14, 18, 0); // 18:00 UTC

const ep = (show: string, n: number, runtimeMs = 22 * MIN, season = 1): EngineItem => ({
  id: `${show}${n}`,
  name: `${show} ${n}`,
  type: 'Episode',
  runtimeMs,
  seriesName: show,
  season,
  episode: n,
});
const show = (key: string, n: number, weight = 50): Group => ({
  key,
  name: key,
  kind: 'show',
  weight,
  items: Array.from({ length: n }, (_, i) => ep(key, i + 1)),
});
const movie = (key: string): Group => ({
  key,
  name: key,
  kind: 'movie',
  weight: 50,
  items: [{ id: key, name: key, type: 'Movie', runtimeMs: 90 * MIN, seriesName: null, season: null, episode: null }],
});

function cfg(over: Omit<Partial<ChannelConfig>, 'breaks'> & { breaks?: Partial<ChannelConfig['breaks']> } = {}): ChannelConfig {
  return {
    number: 1,
    name: 'Test',
    enabled: true,
    sortMode: 'cyclic',
    blockSize: 2,
    episodeStart: 'first',
    includeSpecials: false,
    balance: 'off',
    maxMoviesPerDay: null,
    content: [],
    kind: 'tv',
    category: null,
    radioDisplay: 'visualiser',
    autoCollectionId: null,
    hours: null,
    timeSlots: [],
    marathons: [],
    blocks: [],
    screen: DEFAULT_SCREEN,
    ...over,
    breaks: { enabled: false, alignment: 0, adsPerBreak: 2, adCategories: [], identPosition: 'none', bumperSeconds: 0, minGap: { mode: 'off', minutes: 30, programmes: 2 }, ...over.breaks },
  };
}

function run(
  c: ChannelConfig,
  groups: Group[],
  hours: number,
  opts: { seed?: number; state?: BuildState; recent?: Map<string, number>; ads?: EngineItem[]; idents?: any[]; pools?: Map<string, Group[]>; from?: number } = {},
) {
  const state = opts.state ?? emptyBuildState();
  const from = opts.from ?? T0;
  const rows = buildSchedule({
    cfg: c,
    groups,
    ads: opts.ads ?? [],
    idents: opts.idents ?? [],
    state,
    recent: opts.recent ?? new Map(),
    pools: opts.pools,
    from,
    until: from + hours * 60 * MIN,
    rng: seeded(opts.seed ?? 1),
    tz: tzFor('Europe/London'),
  });
  return { rows, progs: rows.filter((r) => r.kind === 'programme'), state };
}

function expectContiguous(rows: { start: number; end: number }[]) {
  for (let i = 1; i < rows.length; i++) expect(rows[i].start).toBe(rows[i - 1].end);
}

describe('sort modes', () => {
  it('cyclic plays each show in order and loops', () => {
    const { progs } = run(cfg({ sortMode: 'cyclic' }), [show('A', 3)], 3);
    expect(progs.map((p) => p.jellyfinId).slice(0, 5)).toEqual(['A1', 'A2', 'A3', 'A1', 'A2']);
  });

  it('in-order position carries over to the next build', () => {
    const first = run(cfg({ sortMode: 'cyclic' }), [show('A', 10)], 1); // 3 episodes
    const lastState = first.progs[first.progs.length - 1].state!;
    const second = run(cfg({ sortMode: 'cyclic' }), [show('A', 10)], 1, { state: structuredClone(lastState) });
    expect(second.progs[0].jellyfinId).toBe(`A${first.progs.length + 1}`);
  });

  it('block cyclic airs N in a row before switching', () => {
    const { progs } = run(cfg({ sortMode: 'blockCyclic', blockSize: 3 }), [show('A', 9), show('B', 9)], 6);
    const keys = progs.map((p) => p.groupKey);
    for (let i = 0; i + 3 <= 12; i += 3) expect(new Set(keys.slice(i, i + 3)).size).toBe(1);
    expect(keys[0]).not.toBe(keys[3]);
    expect(progs.slice(0, 3).map((p) => p.episode)).toEqual([1, 2, 3]);
  });

  it('random avoids repeats within 7 days while it can', () => {
    const { progs } = run(cfg({ sortMode: 'random' }), [show('A', 20), show('B', 20)], 14); // ~38 airings, 40 items
    const ids = progs.map((p) => p.jellyfinId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('marathon shuffle airs every episode of a show before switching', () => {
    const { progs } = run(cfg({ sortMode: 'marathonShuffle' }), [show('A', 5), show('B', 5)], 4);
    const firstFive = progs.slice(0, 5);
    expect(new Set(firstFive.map((p) => p.groupKey)).size).toBe(1);
    expect(new Set(firstFive.map((p) => p.jellyfinId)).size).toBe(5);
    expect(progs[5].groupKey).not.toBe(progs[0].groupKey);
  });

  it('marathon cyclic runs a show to its end', () => {
    const { progs } = run(cfg({ sortMode: 'marathonCyclic' }), [show('A', 4), show('B', 4)], 4);
    expect(progs.slice(0, 4).map((p) => p.episode)).toEqual([1, 2, 3, 4]);
    expect(progs[4].groupKey).not.toBe(progs[0].groupKey);
  });

  it('round robin cyclic gives each show one episode per round in fixed order', () => {
    const { progs } = run(cfg({ sortMode: 'roundRobinCyclic' }), [show('A', 5), show('B', 5), show('C', 5)], 3);
    expect(progs.slice(0, 6).map((p) => p.jellyfinId)).toEqual(['A1', 'B1', 'C1', 'A2', 'B2', 'C2']);
  });

  it('playlist order plays playlists A–Z first', () => {
    const pl = (key: string, name: string): Group => ({ ...show(key, 2), kind: 'playlist', name });
    const { progs } = run(cfg({ sortMode: 'playlist' }), [pl('Z', 'Zed'), pl('Y', 'Alpha'), show('S', 1)], 2);
    expect(progs.slice(0, 5).map((p) => p.jellyfinId)).toEqual(['Y1', 'Y2', 'Z1', 'Z2', 'S1']);
  });

  it('respects max movies per day', () => {
    const groups = [movie('m1'), movie('m2'), movie('m3'), show('A', 50)];
    const { progs } = run(cfg({ sortMode: 'random', maxMoviesPerDay: 1 }), groups, 5, { seed: 3 });
    // 18:00–23:59 UTC is one London day.
    const movies = progs.filter((p) => p.start < Date.UTC(2026, 11, 15) && p.groupKey!.startsWith('m'));
    expect(movies.length).toBeLessThanOrEqual(1);
  });

  it('alternates shows and films, reusing films once all have played', () => {
    const groups = [movie('m1'), movie('m2'), show('A', 10), show('B', 10)];
    const { progs } = run(cfg({ sortMode: 'cyclic', alternate: { enabled: true, shows: 2, films: 1 } }), groups, 16, { seed: 5 });
    const kinds = progs.slice(0, 12).map((p) => (p.jellyfinId!.startsWith('m') ? 'F' : 'S')).join('');
    expect(kinds).toBe('SSFSSFSSFSSF');
    // Only two films: they come round again rather than the films stopping.
    expect(progs.filter((p) => p.jellyfinId!.startsWith('m')).length).toBeGreaterThan(2);
  });

  it('splits a mixed collection between the shows and films sides', () => {
    const mixed: Group = { key: 'C', name: 'C', kind: 'collection', weight: 50, items: [...movie('mx').items, ...movie('my').items, ep('E', 1), ep('E', 2)] };
    const { progs } = run(cfg({ sortMode: 'random', alternate: { enabled: true, shows: 2, films: 2 } }), [mixed], 10, { seed: 2 });
    const kinds = progs.slice(0, 8).map((p) => (p.jellyfinId!.startsWith('m') ? 'F' : 'S')).join('');
    expect(kinds).toBe('SSFFSSFF');
  });

  it('alternating stops films for the day at the daily limit', () => {
    const groups = [movie('m1'), movie('m2'), show('A', 50)];
    const { progs } = run(cfg({ sortMode: 'cyclic', maxMoviesPerDay: 1, alternate: { enabled: true, shows: 1, films: 1 } }), groups, 5, { seed: 1 });
    const today = progs.filter((p) => p.start < Date.UTC(2026, 11, 15));
    expect(today.filter((p) => p.jellyfinId!.startsWith('m')).length).toBe(1);
    expect(today.length).toBeGreaterThan(3);
  });

  it('weights favour heavier shows', () => {
    const { progs } = run(cfg({ sortMode: 'random' }), [show('A', 500, 100), show('B', 500, 1)], 100, { seed: 7 });
    const a = progs.filter((p) => p.groupKey === 'A').length;
    expect(a / progs.length).toBeGreaterThan(0.9);
  });
});

describe('breaks', () => {
  const ads: EngineItem[] = Array.from({ length: 30 }, (_, i) => ({ id: `ad${i}`, name: `Ad ${i}`, type: 'Video', runtimeMs: 30_000, seriesName: null, season: null, episode: null }));
  const ident = { id: 'i1', name: 'ident', file: 'i1.mp4', durationMs: 10_000 };

  it('fills to the next :30 mark with ads, idents and bumper, in order', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 30, adsPerBreak: 3, adCategories: [], identPosition: 'both', bumperSeconds: 15 } });
    const { rows } = run(c, [show('A', 10)], 3, { ads, idents: [ident] });
    expectContiguous(rows);
    for (const p of rows.filter((r) => r.kind === 'programme')) expect(p.start % (30 * MIN)).toBe(0);
    const brk = rows.slice(1, rows.findIndex((r, i) => i > 0 && r.kind === 'programme'));
    expect(brk[0].kind).toBe('ident');
    expect(brk[brk.length - 1].kind).toBe('ident');
    expect(brk[brk.length - 2].kind).toBe('bumper');
    const adIds = brk.filter((r) => r.kind === 'ad').map((r) => r.jellyfinId);
    expect(new Set(adIds).size).toBe(adIds.length);
  });

  it('uses a standby card when no ad fits the gap', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 30, adsPerBreak: 3, adCategories: [], identPosition: 'none', bumperSeconds: 0 } });
    const { rows } = run(c, [show('A', 10)], 1, { ads: [] });
    expectContiguous(rows);
    expect(rows[1]).toMatchObject({ kind: 'standby', start: T0 + 22 * MIN, end: T0 + 30 * MIN });
  });

  it('plays a fixed number of ads with no alignment', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 0, adsPerBreak: 4, adCategories: [], identPosition: 'none', bumperSeconds: 0 } });
    const { rows } = run(c, [show('A', 10)], 1, { ads });
    expect(rows.slice(1, 5).map((r) => r.kind)).toEqual(['ad', 'ad', 'ad', 'ad']);
    expect(rows[5].kind).toBe('programme');
  });

  it('nextMark rounds up to the mark', () => {
    expect(nextMark(T0, 30)).toBe(T0);
    expect(nextMark(T0 + 1, 15)).toBe(T0 + 15 * MIN);
    expect(nextMark(T0 + 31 * MIN, 60)).toBe(T0 + 60 * MIN);
  });
});

describe('5-minute starts', () => {
  const c = cfg({ breaks: { enabled: true, alignment: 5, adsPerBreak: 3, adCategories: [], identPosition: 'both', bumperSeconds: 45 } });
  const id5 = { id: 'i', name: 'i', file: 'i.mp4', durationMs: 5000 };
  const ads30 = Array.from({ length: 20 }, (_, i) => ({ id: `ad${i}`, name: `ad${i}`, type: 'Video', runtimeMs: 30_000, seriesName: null, season: null, episode: null }));
  const odd = (ms: number): Group => ({ key: 'A', name: 'A', kind: 'show', weight: 50, items: [ep('A', 1, ms), ep('A', 2, ms)] });

  it('stretches the bumper so the end ident finishes on the 5-minute mark', () => {
    const { rows } = run(c, [odd(21 * MIN + 10_000)], 1, { ads: ads30, idents: [id5] });
    expectContiguous(rows);
    const next = rows.findIndex((r, i) => i > 0 && r.kind === 'programme');
    expect(rows[next].start).toBe(T0 + 25 * MIN);
    const brk = rows.slice(1, next);
    expect(brk.map((r) => r.kind)).toEqual(['ident', ...brk.slice(1, -2).map(() => 'ad'), 'bumper', 'ident']);
    const bumper = brk[brk.length - 2];
    expect(bumper.end - bumper.start).toBeLessThanOrEqual(45_000);
    expect(bumper.end - bumper.start).toBeGreaterThan(0);
  });

  it('moves to the next mark when the gap is under a minute', () => {
    const { rows } = run(c, [odd(4 * MIN + 30_000)], 1, { ads: ads30, idents: [id5] });
    const next = rows.findIndex((r, i) => i > 0 && r.kind === 'programme');
    expect(rows[next].start).toBe(T0 + 10 * MIN);
  });

  it('uses standby when ads and the longest bumper leave time over', () => {
    const { rows } = run(c, [odd(22 * MIN)], 1, { ads: [], idents: [id5] });
    const next = rows.findIndex((r, i) => i > 0 && r.kind === 'programme');
    expect(rows[next].start).toBe(T0 + 25 * MIN);
    const bumper = rows.find((r) => r.kind === 'bumper')!;
    expect(bumper.end - bumper.start).toBe(45_000);
    expect(rows.some((r) => r.kind === 'standby')).toBe(true);
  });

  it('keeps the bumper between its shortest and longest', () => {
    const mm = cfg({ breaks: { enabled: true, alignment: 5, adsPerBreak: 3, identPosition: 'both', bumperSeconds: 100, bumperMinSeconds: 40 } });
    for (const len of [21 * MIN + 10_000, 21 * MIN + 50_000, 22 * MIN, 23 * MIN + 30_000]) {
      const { rows } = run(mm, [odd(len)], 1, { ads: ads30, idents: [id5] });
      expectContiguous(rows);
      const next = rows.findIndex((r, i) => i > 0 && r.kind === 'programme');
      expect(rows[next].start % (5 * MIN)).toBe(0);
      const bumper = rows.slice(0, next).find((r) => r.kind === 'bumper')!;
      expect(bumper.end - bumper.start).toBeGreaterThanOrEqual(40_000);
      expect(bumper.end - bumper.start).toBeLessThanOrEqual(100_000);
    }
  });
});

describe('ad rotation', () => {
  const ads = Array.from({ length: 7 }, (_, i) => ({ id: `ad${i}`, name: 'ad', type: 'Video', runtimeMs: 30_000, seriesName: null, season: null, episode: null }));
  it('plays every ad once before any repeats, then reshuffles', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 0, adsPerBreak: 3 } });
    const { rows } = run(c, [show('A', 40)], 8, { ads });
    const played = rows.filter((r) => r.kind === 'ad').map((r) => r.jellyfinId!);
    expect(played.length).toBeGreaterThanOrEqual(21);
    for (let i = 0; i + 7 <= 21; i += 7) expect(new Set(played.slice(i, i + 7)).size).toBe(7);
    // A different order next round.
    expect(played.slice(7, 14)).not.toEqual(played.slice(0, 7));
  });
  it('keeps its place across builds', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 0, adsPerBreak: 3 } });
    const first = run(c, [show('A', 40)], 1, { ads });
    const last = first.progs[first.progs.length - 1];
    const before = first.rows.filter((r) => r.kind === 'ad').map((r) => r.jellyfinId!);
    expect(before.length % 7).not.toBe(0);
    const second = run(c, [show('A', 40)], 3, { ads, state: structuredClone(last.state!), from: first.rows.at(-1)!.end });
    const played = [...before, ...second.rows.filter((r) => r.kind === 'ad').map((r) => r.jellyfinId!)];
    for (let i = 0; i + 7 <= played.length; i += 7) expect(new Set(played.slice(i, i + 7)).size).toBe(7);
  });
});

describe('minimum gap between ad breaks', () => {
  const ads = Array.from({ length: 6 }, (_, i) => ({ id: `ad${i}`, name: 'ad', type: 'Video', runtimeMs: 30_000, seriesName: null, season: null, episode: null }));
  const breaksAfter = (rows: { kind: string }[]) => {
    const out: boolean[] = [];
    rows.forEach((r, i) => r.kind === 'programme' && out.push(rows[i + 1]?.kind === 'ad'));
    return out.slice(0, -1);
  };
  it('runs programmes straight on until N programmes have aired', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 0, adsPerBreak: 2, minGap: { mode: 'programmes', minutes: 30, programmes: 3 } } });
    const { rows } = run(c, [show('A', 20)], 4, { ads });
    expect(breaksAfter(rows).slice(0, 6)).toEqual([false, false, true, false, false, true]);
    // Without a break, the next programme starts the moment the last one ends.
    const progs = rows.filter((r) => r.kind === 'programme');
    expect(progs[1].start).toBe(progs[0].end);
  });
  it('waits for enough programme time', () => {
    // 22-minute episodes, 40 minutes needed: a break after every second episode.
    const c = cfg({ breaks: { enabled: true, alignment: 0, adsPerBreak: 2, minGap: { mode: 'minutes', minutes: 40, programmes: 1 } } });
    const { rows } = run(c, [show('A', 20)], 4, { ads });
    expect(breaksAfter(rows).slice(0, 4)).toEqual([false, true, false, true]);
  });
  it('needs both when set to both', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 0, adsPerBreak: 2, minGap: { mode: 'both', minutes: 60, programmes: 2 } } });
    const { rows } = run(c, [show('A', 20)], 5, { ads });
    expect(breaksAfter(rows).slice(0, 6)).toEqual([false, false, true, false, false, true]);
  });
  it('carries the count into the next build', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 0, adsPerBreak: 2, minGap: { mode: 'programmes', minutes: 30, programmes: 3 } } });
    const first = run(c, [show('A', 20)], 0.5, { ads }); // two episodes, no break yet
    const last = first.progs[first.progs.length - 1];
    expect(first.rows.some((r) => r.kind === 'ad')).toBe(false);
    const second = run(c, [show('A', 20)], 1, { ads, state: structuredClone(last.state!), from: last.end });
    // Two have aired, so the next one completes the three.
    expect(second.rows.slice(0, 2).map((r) => r.kind)).toEqual(['programme', 'ad']);
  });
  it('starts the count again when the last build ended with a break', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 0, adsPerBreak: 2, minGap: { mode: 'programmes', minutes: 30, programmes: 3 } } });
    const first = run(c, [show('A', 20)], 1, { ads }); // three episodes, then a break
    expect(first.rows.at(-1)!.kind).toBe('ad');
    const second = run(c, [show('A', 20)], 1.5, { ads, state: structuredClone(first.progs.at(-1)!.state!), from: first.rows.at(-1)!.end });
    expect(second.rows.slice(0, 4).map((r) => r.kind)).toEqual(['programme', 'programme', 'programme', 'ad']);
  });
});

describe('filler', () => {
  it('uses at most one ident before the standby card', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 30, adsPerBreak: 3, adCategories: [], identPosition: 'none', bumperSeconds: 0 } });
    const { rows } = run(c, [show('A', 10)], 1, { ads: [], idents: [{ id: 'i', name: 'i', file: 'i.mp4', durationMs: 4000 }] });
    expect(rows.slice(1, 3).map((r) => r.kind)).toEqual(['ident', 'standby']);
    expect(rows[2].end).toBe(T0 + 30 * MIN);
  });
});

describe('advanced scheduling', () => {
  const HOUR = 60 * MIN;
  const DAY0 = Date.UTC(2026, 11, 14); // Monday, London = UTC in December
  const sel = (itemId: string) => ({ itemId, type: 'Series', name: itemId, weight: 50 });
  const minutesOf = (t: number) => ((t - DAY0) % (24 * HOUR)) / MIN;

  it('goes off air in an offline block and finishes programmes before it', () => {
    const c = cfg({ blocks: [{ id: 'o', kind: 'offline', day: 1, start: 20 * 60, duration: 120, content: [] }] });
    const { rows } = run(c, [show('A', 50)], 5);
    expectContiguous(rows);
    const off = rows.find((r) => r.kind === 'offline')!;
    expect(off.start).toBe(DAY0 + 20 * HOUR);
    expect(off.end).toBe(DAY0 + 22 * HOUR);
    for (const r of rows.filter((x) => x.kind === 'programme')) expect(r.end <= off.start || r.start >= off.end).toBe(true);
  });

  it('keeps the channel inside its hours', () => {
    const c = cfg({ hours: { start: 18 * 60, end: 20 * 60 } });
    const { rows } = run(c, [show('A', 50)], 6);
    const progs = rows.filter((r) => r.kind === 'programme');
    for (const p of progs) {
      expect(minutesOf(p.start)).toBeGreaterThanOrEqual(18 * 60);
      expect(minutesOf(p.end - 1)).toBeLessThan(20 * 60);
    }
    expect(rows.some((r) => r.kind === 'offline' && r.start === DAY0 + 20 * HOUR)).toBe(true);
  });

  it('swaps the content pool inside a swap block', () => {
    const c = cfg({ blocks: [{ id: 's', kind: 'swap', day: 1, start: 19 * 60, duration: 60, content: [sel('K')] }] });
    const pools = new Map([['swap:s', [show('K', 10)]]]);
    const { progs } = run(c, [show('A', 50)], 3, { pools });
    for (const p of progs) {
      const inside = p.start >= DAY0 + 19 * HOUR && p.start < DAY0 + 20 * HOUR;
      expect(p.groupKey).toBe(inside ? 'K' : 'A');
      if (inside) expect(p.end).toBeLessThanOrEqual(DAY0 + 20 * HOUR);
    }
  });

  it('hard-start slot cuts the programme off; gentle waits', () => {
    const long = (key: string): Group => ({ key, name: key, kind: 'show', weight: 50, items: [ep(key, 1, 50 * MIN), ep(key, 2, 50 * MIN)] });
    const slot = (start: 'hard' | 'gentle') =>
      cfg({ timeSlots: [{ id: 'x', days: [1], time: 19 * 60 + 30, content: [sel('S')], end: 'natural', start }] });
    const pools = new Map([['slot:x', [show('S', 5)]]]);

    const hard = run(slot('hard'), [long('A')], 3, { pools }).progs;
    const sHard = hard.find((p) => p.groupKey === 'S')!;
    expect(sHard.start).toBe(DAY0 + 19.5 * HOUR);
    expect(hard[hard.indexOf(sHard) - 1].end).toBe(DAY0 + 19.5 * HOUR);

    const gentle = run(slot('gentle'), [long('A')], 3, { pools }).progs;
    const sGentle = gentle.find((p) => p.groupKey === 'S')!;
    expect(sGentle.start).toBe(DAY0 + 19 * HOUR + 40 * MIN); // after 18:00 50m + 18:50 50m
  });

  it('a slot with an end time keeps going until then', () => {
    const c = cfg({ timeSlots: [{ id: 'x', days: [1], time: 19 * 60, content: [sel('S')], end: 20 * 60, start: 'hard' }] });
    const { progs } = run(c, [show('A', 50)], 3, { pools: new Map([['slot:x', [show('S', 10)]]]) });
    const s = progs.filter((p) => p.groupKey === 'S');
    expect(s.map((p) => p.episode)).toEqual([1, 2]);
    expect(s[0].start).toBe(DAY0 + 19 * HOUR);
    const after = progs.find((p) => p.start >= DAY0 + 20 * HOUR)!;
    expect(after.groupKey).toBe('A');
  });

  it('runs a weekly marathon from where the show left off, for N episodes', () => {
    const m = {
      id: 'm',
      content: [sel('A')],
      time: 19 * 60,
      repeat: { every: 'week' as const, weekday: 1 },
      length: { kind: 'episodes' as const, value: 4 },
      startFrom: 'last' as const,
    };
    const A = show('A', 20);
    const { progs } = run(cfg({ sortMode: 'cyclic', marathons: [m] }), [A, show('B', 20, 1)], 4, { pools: new Map([['marathon:m', [A]]]) });
    const before = progs.filter((p) => p.start < DAY0 + 19 * HOUR && p.groupKey === 'A').length;
    const mar = progs.filter((p) => p.start >= DAY0 + 19 * HOUR).slice(0, 4);
    expect(mar.map((p) => p.groupKey)).toEqual(['A', 'A', 'A', 'A']);
    expect(mar.map((p) => p.episode)).toEqual([before + 1, before + 2, before + 3, before + 4]);
    expect(mar[0].start).toBe(DAY0 + 19 * HOUR);
  });

  it('a duration marathon stops after the last episode that fits', () => {
    const m = {
      id: 'm',
      content: [sel('A')],
      time: 19 * 60,
      repeat: { every: 'day' as const },
      length: { kind: 'minutes' as const, value: 60 },
      startFrom: 'episode' as const,
      startEpisodeId: 'A3',
    };
    const A = show('A', 20);
    const { progs } = run(cfg({ marathons: [m] }), [show('B', 20)], 3, { pools: new Map([['marathon:m', [A]]]) });
    expect(progs.filter((p) => p.groupKey === 'A').map((p) => p.episode)).toEqual([3, 4]);
  });

  it('only airs a show inside its own hours', () => {
    const A = { ...show('A', 30), hours: { start: 19 * 60, end: 20 * 60 } };
    const { progs } = run(cfg({ sortMode: 'random' }), [A, show('B', 30)], 4);
    for (const p of progs.filter((x) => x.groupKey === 'A')) {
      expect(minutesOf(p.start)).toBeGreaterThanOrEqual(19 * 60);
      expect(minutesOf(p.end)).toBeLessThanOrEqual(20 * 60);
    }
  });

  it('seasonal content only airs in its dates', () => {
    const xmas = { ...show('X', 30), seasonal: { from: '12-01', to: '12-31' } };
    const summer = { ...show('S', 30), seasonal: { from: '06-01', to: '08-31' } };
    const { progs } = run(cfg({ sortMode: 'random' }), [xmas, summer, show('B', 30)], 10);
    expect(progs.some((p) => p.groupKey === 'X')).toBe(true);
    expect(progs.some((p) => p.groupKey === 'S')).toBe(false);
  });

  it('a monthly marathon on the first Monday', async () => {
    const { repeatsOn } = await import('../src/engine/plan.js');
    const tz = tzFor('Europe/London');
    const r = { every: 'month' as const, monthMode: 'weekday' as const, nth: 1, weekday: 1 };
    expect(repeatsOn(r, tz.date(Date.UTC(2026, 11, 7)), tz)).toBe(true);
    expect(repeatsOn(r, tz.date(Date.UTC(2026, 11, 14)), tz)).toBe(false);
    const last = { every: 'month' as const, monthMode: 'weekday' as const, nth: 5, weekday: 1 };
    expect(repeatsOn(last, tz.date(Date.UTC(2026, 11, 28)), tz)).toBe(true);
    const fort = { every: 'fortnight' as const, weekday: 1, anchor: '2026-12-07' };
    expect(repeatsOn(fort, tz.date(Date.UTC(2026, 11, 21)), tz)).toBe(true);
    expect(repeatsOn(fort, tz.date(Date.UTC(2026, 11, 14)), tz)).toBe(false);
  });

  it('a gentle slot under the last programme of a build still runs in the next build', () => {
    const long: Group = { key: 'A', name: 'A', kind: 'show', weight: 50, items: [ep('A', 1, 50 * MIN), ep('A', 2, 50 * MIN), ep('A', 3, 50 * MIN)] };
    const c = cfg({ timeSlots: [{ id: 'x', days: [1], time: 18 * 60 + 30, content: [sel('S')], end: 'natural', start: 'gentle' }] });
    const pools = new Map([['slot:x', [show('S', 5)]]]);
    // First build stops at 18:20 but its programme runs to 18:50, past the 18:30 slot.
    const first = run(c, [long], 1 / 3, { pools });
    expect(first.progs.map((p) => p.groupKey)).toEqual(['A']);
    const tail = first.rows[first.rows.length - 1];
    const second = run(c, [long], 2, { pools, from: tail.end, state: structuredClone(first.progs[0].state!) });
    expect(second.progs[0].groupKey).toBe('S');
    expect(second.progs.filter((p) => p.groupKey === 'S').length).toBe(1);
  });
});

describe('no programme airs twice in a row', () => {
  const HOUR = 60 * MIN;
  const DAY0 = Date.UTC(2026, 11, 14);
  const sel = (itemId: string) => ({ itemId, type: 'Movie', name: itemId, weight: 50 });
  const repeats = (progs: { jellyfinId: string | null }[]) => progs.filter((p, i) => i > 0 && p.jellyfinId === progs[i - 1].jellyfinId).length;
  const modes: ChannelConfig['sortMode'][] = [
    'random', 'cyclic', 'blockShuffle', 'blockCyclic', 'marathonShuffle', 'marathonCyclic', 'roundRobinShuffle', 'roundRobinCyclic', 'playlist',
  ];

  it.each(modes)('%s, with little content and the same film in two groups', (sortMode) => {
    const box: Group = { key: 'box', name: 'box', kind: 'collection', weight: 50, items: [...movie('m1').items, ...movie('m2').items] };
    for (let seed = 1; seed <= 30; seed++) {
      expect(repeats(run(cfg({ sortMode }), [movie('m1'), box], 72, { seed }).progs)).toBe(0);
      expect(repeats(run(cfg({ sortMode }), [movie('m1'), movie('m2')], 72, { seed }).progs)).toBe(0);
      expect(repeats(run(cfg({ sortMode }), [show('A', 3)], 24, { seed }).progs)).toBe(0);
    }
  });

  it('alternating with a single film moves on to a show instead', () => {
    const c = cfg({ sortMode: 'random', alternate: { enabled: true, shows: 2, films: 2 } });
    expect(repeats(run(c, [movie('m1'), show('A', 5)], 48).progs)).toBe(0);
  });

  it('remembers the last programme of the previous build', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { progs } = run(cfg({ sortMode: 'random' }), [movie('m1'), movie('m2')], 1, { seed, recent: new Map([['m2', T0 - 5 * HOUR], ['m1', T0 - 2 * HOUR]]) });
      expect(progs[0].jellyfinId).toBe('m2');
    }
  });

  it('keeps a booked film off air just before and after its slot', () => {
    const c = cfg({ sortMode: 'random', timeSlots: [{ id: 'x', days: [0, 1, 2, 3, 4, 5, 6], time: 21 * 60, content: [sel('m1')], end: 'natural', start: 'hard' }] });
    const pools = new Map([['slot:x', [movie('m1')]]]);
    for (let seed = 1; seed <= 30; seed++) {
      const { progs } = run(c, [movie('m1'), movie('m2'), movie('m3')], 96, { seed, pools });
      expect(repeats(progs)).toBe(0);
      expect(progs.find((p) => p.start === DAY0 + 21 * HOUR)?.jellyfinId).toBe('m1');
    }
  });

  it('no repeats going into, during or out of a marathon', () => {
    const A = show('A', 6);
    for (const startFrom of ['last', 'random', 'episode'] as const) {
      const m = { id: 'm', content: [sel('A')], time: 21 * 60, repeat: { every: 'day' as const }, length: { kind: 'episodes' as const, value: 4 }, startFrom, startEpisodeId: 'A3' };
      for (const sortMode of modes) {
        for (let seed = 1; seed <= 20; seed++) {
          const { progs } = run(cfg({ sortMode, marathons: [m] }), [A], 72, { seed, pools: new Map([['marathon:m', [A]]]) });
          expect(repeats(progs)).toBe(0);
          if (startFrom === 'episode') expect(progs.find((p) => p.start === DAY0 + 21 * HOUR)?.jellyfinId).toBe('A3');
        }
      }
    }
  });

  it('still repeats when the channel only has one programme', () => {
    const { rows } = run(cfg({ sortMode: 'random' }), [movie('m1')], 6);
    expect(rows.every((r) => r.kind === 'programme')).toBe(true);
  });
});

describe('ad breaks during films', () => {
  const ads = Array.from({ length: 12 }, (_, i) => ({ id: `ad${i}`, name: 'ad', type: 'Video', runtimeMs: 30_000, seriesName: null, season: null, episode: null }));
  const film = (key: string, chapterMins: number[], type = 'Movie'): Group => {
    const g = movie(key);
    return { ...g, items: [{ ...g.items[0], type, chapters: chapterMins.map((m) => m * MIN) }] };
  };
  const films = (chapterMins: number[], type?: string) => [film('F', chapterMins, type), film('G', chapterMins, type)];
  const withBreaks = (filmBreaks: number, over: Partial<ChannelConfig> = {}) =>
    cfg({ ...over, breaks: { enabled: true, alignment: 5, bumperSeconds: 45, bumperMinSeconds: 15, filmBreaks } });

  it('picks the chapters nearest to even spacing', () => {
    const at = (chapters: number[], n: number) => filmBreakPoints(90 * MIN, chapters.map((m) => m * MIN), n).map((p) => p / MIN);
    expect(at([0, 10, 28, 41, 47, 63, 85], 1)).toEqual([47]);
    expect(at([0, 10, 28, 41, 47, 63, 85], 2)).toEqual([28, 63]);
    // Nothing near the middle: only opening titles and end credits.
    expect(at([0, 3, 86], 1)).toEqual([]);
    expect(at([], 1)).toEqual([]);
    expect(at([0, 45], 0)).toEqual([]);
  });

  it('pauses a film for ads and resumes it on a start mark, where it left off', () => {
    const { rows, progs } = run(withBreaks(1), films([0, 20, 44, 70]), 3, { ads });
    expectContiguous(rows);
    const [a, b, c] = progs;
    expect([a.jellyfinId, b.jellyfinId]).toEqual([a.jellyfinId, a.jellyfinId]);
    expect(c.jellyfinId).not.toBe(a.jellyfinId);
    expect(a.end - a.start).toBe(44 * MIN);
    expect(b.end - b.start).toBe(46 * MIN);
    expect(b.start).toBe(T0 + 45 * MIN);
    expect(a.part).toEqual({ offsetMs: 0, runtimeMs: 90 * MIN, start: a.start, end: b.end });
    expect(b.part).toEqual({ ...a.part, offsetMs: 44 * MIN });
    expect(rows.some((r) => r.kind === 'ad' && r.start >= a.end && r.end <= b.start)).toBe(true);
  });

  it('leaves films without chapters, episodes and channels without ads alone', () => {
    const unsplit = (rows: { part?: unknown }[]) => rows.every((r) => !r.part);
    expect(unsplit(run(withBreaks(1), films([]), 6, { ads }).rows)).toBe(true);
    expect(unsplit(run(withBreaks(1), films([0, 45], 'Episode'), 6, { ads }).rows)).toBe(true);
    expect(unsplit(run(withBreaks(1), films([0, 45]), 6).rows)).toBe(true);
    expect(unsplit(run(withBreaks(0), films([0, 45]), 6, { ads }).rows)).toBe(true);
  });

  it('drops breaks rather than cut the end off before going off air', () => {
    // Off air 93 minutes in: a 90-minute film only fits unbroken.
    const off = (min: number) => ({ blocks: [{ id: 'o', kind: 'offline' as const, day: 1, start: 18 * 60 + min, duration: 60, content: [] }] });
    const tight = run(withBreaks(2, off(93)), films([0, 30, 45, 60]), 1, { ads }).progs;
    expect(tight.map((p) => p.end - p.start)).toEqual([90 * MIN]);
    // 97 minutes leaves room for one break of the two.
    const one = run(withBreaks(2, off(97)), films([0, 30, 45, 60]), 1, { ads }).progs;
    expect(one.map((p) => p.part?.offsetMs)).toEqual([0, 45 * MIN]);
  });

  it("keeps a film's breaks inside its own hours", () => {
    const [f] = films([0, 45]);
    const { progs } = run(withBreaks(1), [{ ...f, hours: { start: 18 * 60, end: 19 * 60 + 32 } }], 0.5, { ads });
    expect(progs.map((p) => p.end - p.start)).toEqual([90 * MIN]);
  });

  it('counts them as ad breaks for the minimum gap', () => {
    const c = withBreaks(1);
    c.breaks.minGap = { mode: 'minutes', minutes: 60, programmes: 1 };
    const { rows, progs } = run(c, films([0, 45]), 2, { ads });
    // 45 minutes since the break in the film: the next one starts straight away.
    expect(progs[2].start).toBe(progs[1].end);
    expect(rows.filter((r) => r.kind === 'programme').length).toBe(4);
  });
});
