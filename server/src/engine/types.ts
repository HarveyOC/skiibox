export interface EngineItem {
  id: string;
  name: string;
  type: string;
  runtimeMs: number;
  seriesName: string | null;
  season: number | null;
  episode: number | null;
}

export type GroupKind = 'show' | 'movie' | 'collection' | 'playlist' | 'single';

/** A show, movie, collection or playlist: the unit that weights and sort modes work on. */
export interface Group {
  key: string;
  name: string;
  kind: GroupKind;
  weight: number;
  /** In broadcast order (season, episode) or playlist order. */
  items: EngineItem[];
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

export type Rng = () => number;
