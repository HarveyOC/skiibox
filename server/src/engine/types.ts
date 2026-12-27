export interface EngineItem {
  id: string;
  name: string;
  type: string;
  runtimeMs: number;
  seriesName: string | null;
  season: number | null;
  episode: number | null;
  /** Films: where each chapter starts, in ms. Only read when the channel has ad breaks during films. */
  chapters?: number[];
}

import type { HoursWindow } from '@skiibox/shared';

export type GroupKind = 'show' | 'movie' | 'collection' | 'playlist' | 'single';

/** A show, movie, collection or playlist: the unit that weights and sort modes work on. */
export interface Group {
  key: string;
  name: string;
  kind: GroupKind;
  weight: number;
  /** In broadcast order (season, episode) or playlist order. */
  items: EngineItem[];
  /** Restrict hours for this group. */
  hours?: HoursWindow;
  /** Seasonal date range (MM-DD). */
  seasonal?: { from: string; to: string };
}

/** Persisted between builds so in-order shows keep their place. */
export interface EngineState {
  /** Next index to play, per group, for in-order modes. */
  positions: Record<string, number>;
  /** Block and marathon-cyclic progress. */
  block: { key: string; remaining: number } | null;
  /** Marathon shuffle: episodes of the current show still to air. */
  queue: { key: string; ids: string[] } | null;
  round: { order: string[]; idx: number } | null;
  playlist: { seed: number; idx: number } | null;
  movies: { day: string; count: number };
  lastKey: string | null;
  /** Alternating shows and films: which side is on and how many more it plays. */
  alt?: { films: boolean; left: number };
}

export const emptyState = (): EngineState => ({
  positions: {},
  block: null,
  queue: null,
  round: null,
  playlist: null,
  movies: { day: '', count: 0 },
  lastKey: null,
});

/** Everything a build carries forward. Saved on each programme row. */
export interface BuildState {
  main: EngineState;
  /** Pickers for time slots, marathons and content swaps, by pool key. */
  subs: Record<string, EngineState>;
  /** Time slots and marathons already run, as "key@start". */
  done: string[];
  /** Start of the programme this state follows. */
  at: number;
  /** Programme time and count since the last ad break, for the minimum gap between ads. */
  gap?: { ms: number; count: number };
  /** Ads still to play this time round, in order. Every ad plays once before any repeats. */
  adDeck?: string[];
}

export const emptyBuildState = (): BuildState => ({ main: emptyState(), subs: {}, done: [], at: 0 });

/** Older schedules stored a bare EngineState. */
export function toBuildState(s: unknown): BuildState {
  if (!s || typeof s !== 'object') return emptyBuildState();
  if ('main' in s) return s as BuildState;
  return { main: s as EngineState, subs: {}, done: [], at: 0 };
}

export type Rng = () => number;
