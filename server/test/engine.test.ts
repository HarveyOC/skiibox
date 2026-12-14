import { describe, expect, it } from 'vitest';
import type { ChannelConfig } from '@skiibox/shared';
import { buildSchedule, dayKeyFor } from '../src/engine/build.js';
import { nextMark } from '../src/engine/breaks.js';
import { seeded } from '../src/engine/rng.js';
import { emptyState, type EngineItem, type Group } from '../src/engine/types.js';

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

function cfg(over: Partial<ChannelConfig> = {}): ChannelConfig {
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
    ...over,
    breaks: { enabled: false, alignment: 0, adsPerBreak: 2, adCategories: [], identPosition: 'none', bumperSeconds: 0, ...over.breaks },
  };
}

function run(c: ChannelConfig, groups: Group[], hours: number, opts: { seed?: number; state?: ReturnType<typeof emptyState>; ads?: EngineItem[]; idents?: any[] } = {}) {
  const state = opts.state ?? emptyState();
  const rows = buildSchedule({
    cfg: c,
    groups,
    ads: opts.ads ?? [],
    idents: opts.idents ?? [],
    state,
    recent: new Map(),
    from: T0,
    until: T0 + hours * 60 * MIN,
    rng: seeded(opts.seed ?? 1),
    dayKey: dayKeyFor('Europe/London'),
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
    expect(brk[brk.length - 1].kind).toBe('bumper');
    expect(brk[brk.length - 2].kind).toBe('ident');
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

describe('filler', () => {
  it('uses at most one ident before the standby card', () => {
    const c = cfg({ breaks: { enabled: true, alignment: 30, adsPerBreak: 3, adCategories: [], identPosition: 'none', bumperSeconds: 0 } });
    const { rows } = run(c, [show('A', 10)], 1, { ads: [], idents: [{ id: 'i', name: 'i', file: 'i.mp4', durationMs: 4000 }] });
    expect(rows.slice(1, 3).map((r) => r.kind)).toEqual(['ident', 'standby']);
    expect(rows[2].end).toBe(T0 + 30 * MIN);
  });
});
