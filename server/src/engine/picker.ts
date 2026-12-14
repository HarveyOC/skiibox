import type { ChannelConfig } from '@skiibox/shared';
import { randInt, seeded, shuffle, weightedPick } from './rng.js';
import type { EngineItem, EngineState, Group, Rng } from './types.js';

const DAY = 24 * 60 * 60 * 1000;
export const REPEAT_WINDOW_MS = 7 * DAY;

type Cfg = Pick<ChannelConfig, 'sortMode' | 'blockSize' | 'episodeStart' | 'balance' | 'maxMoviesPerDay'>;

export interface Choice {
  item: EngineItem;
  group: Group;
}

const CYCLIC_MODES = new Set(['cyclic', 'blockCyclic', 'marathonCyclic', 'roundRobinCyclic']);

/**
 * Chooses the next programme for a channel. Mutates `state` and `recent` as it goes.
 * `recent` maps item id to the last time it aired, for the 7-day repeat rule.
 */
export class Picker {
  private byKey: Map<string, Group>;

  constructor(
    private cfg: Cfg,
    private groups: Group[],
    public state: EngineState,
    private rng: Rng,
    private recent: Map<string, number>,
    private dayKey: (t: number) => string,
  ) {
    this.groups = groups.filter((g) => g.items.length > 0);
    this.byKey = new Map(this.groups.map((g) => [g.key, g]));
  }

  get empty() {
    return this.groups.length === 0;
  }

  next(at: number): Choice {
    if (this.empty) throw new Error('Channel has no playable content');
    const s = this.state;
    const day = this.dayKey(at);
    if (s.movies.day !== day) s.movies = { day, count: 0 };

    const pick = this.pickFor(at);
    s.lastKey = pick.group.key;
    if (pick.group.kind === 'movie') s.movies.count++;
    this.recent.set(pick.item.id, at);
    return pick;
  }

  private pickFor(at: number): Choice {
    const s = this.state;
    const mode = this.cfg.sortMode;
    switch (mode) {
      case 'random': {
        const g = this.weighted();
        return { group: g, item: this.randomItem(g, at) };
      }
      case 'cyclic': {
        const g = this.weighted();
        return { group: g, item: this.inOrder(g) };
      }
      case 'blockShuffle':
      case 'blockCyclic': {
        let g = s.block ? this.byKey.get(s.block.key) : undefined;
        if (!g || !s.block || s.block.remaining <= 0) {
          g = this.weighted(true);
          const n = Math.max(2, this.cfg.blockSize || 2);
          s.block = { key: g.key, remaining: Math.min(n, g.items.length) };
        }
        s.block.remaining--;
        return { group: g, item: mode === 'blockShuffle' ? this.randomItem(g, at) : this.inOrder(g) };
      }
      case 'marathonShuffle': {
        let g = s.queue ? this.byKey.get(s.queue.key) : undefined;
        while (true) {
          if (!g || !s.queue || s.queue.ids.length === 0) {
            g = this.weighted(true);
            s.queue = { key: g.key, ids: shuffle(g.items.map((i) => i.id), this.rng) };
          }
          const id = s.queue.ids.shift()!;
          const item = g.items.find((i) => i.id === id);
          if (item) return { group: g, item };
        }
      }
      case 'marathonCyclic': {
        let g = s.block ? this.byKey.get(s.block.key) : undefined;
        if (!g || !s.block || s.block.remaining <= 0) {
          g = this.weighted(true);
          const pos = this.position(g);
          s.block = { key: g.key, remaining: g.items.length - pos };
        }
        s.block.remaining--;
        return { group: g, item: this.inOrder(g) };
      }
      case 'roundRobinShuffle':
      case 'roundRobinCyclic': {
        for (let guard = 0; guard < this.groups.length * 2 + 2; guard++) {
          if (!s.round || s.round.idx >= s.round.order.length) {
            const keys = this.groups.map((g) => g.key);
            s.round = { order: mode === 'roundRobinShuffle' ? shuffle(keys, this.rng) : keys, idx: 0 };
          }
          const g = this.byKey.get(s.round.order[s.round.idx++]);
          if (!g || !this.movieAllowed(g)) continue;
          return { group: g, item: mode === 'roundRobinShuffle' ? this.randomItem(g, at) : this.inOrder(g) };
        }
        // Every group is a movie over today's limit: ignore the limit rather than air nothing.
        const g = this.groups[randInt(this.rng, this.groups.length)];
        return { group: g, item: this.inOrder(g) };
      }
      case 'playlist': {
        const seq = this.playlistSequence();
        if (!s.playlist || s.playlist.idx >= seq.length) {
          s.playlist = { seed: Math.floor(this.rng() * 2 ** 31), idx: 0 };
          return this.pickFor(at);
        }
        return seq[s.playlist.idx++];
      }
    }
  }

  /** Playlists A–Z in their own order, then everything else shuffled. */
  private playlistSequence(): Choice[] {
    const seed = this.state.playlist?.seed ?? 0;
    const lists = this.groups.filter((g) => g.kind === 'playlist').sort((a, b) => a.name.localeCompare(b.name));
    const rest = this.groups.filter((g) => g.kind !== 'playlist');
    const seq: Choice[] = lists.flatMap((g) => g.items.map((item) => ({ group: g, item })));
    const others = rest.flatMap((g) => g.items.map((item) => ({ group: g, item })));
    return seq.concat(shuffle(others, seeded(seed)));
  }

  private movieAllowed(g: Group) {
    const max = this.cfg.maxMoviesPerDay;
    return g.kind !== 'movie' || max == null || this.state.movies.count < max;
  }

  /** Weighted group choice, honouring balance and the daily movie limit. */
  private weighted(preferChange = false): Group {
    let pool = this.groups.filter((g) => this.movieAllowed(g));
    if (pool.length === 0) pool = this.groups;
    if (preferChange && pool.length > 1) pool = pool.filter((g) => g.key !== this.state.lastKey);
    const balance = CYCLIC_MODES.has(this.cfg.sortMode) ? 'off' : this.cfg.balance;
    return weightedPick(
      pool,
      (g) => {
        if (balance === 'count') return g.weight * g.items.length;
        if (balance === 'runtime') return (g.weight * g.items.reduce((a, i) => a + i.runtimeMs, 0)) / 3_600_000;
        return g.weight;
      },
      this.rng,
    );
  }

  private position(g: Group): number {
    let pos = this.state.positions[g.key];
    if (pos === undefined) pos = this.cfg.episodeStart === 'random' ? randInt(this.rng, g.items.length) : 0;
    return pos % g.items.length;
  }

  private inOrder(g: Group): EngineItem {
    const pos = this.position(g);
    this.state.positions[g.key] = (pos + 1) % g.items.length;
    return g.items[pos];
  }

  /** Random item that hasn't aired in the last 7 days, or the one that aired longest ago. */
  private randomItem(g: Group, at: number): EngineItem {
    const fresh = g.items.filter((i) => {
      const t = this.recent.get(i.id);
      return t === undefined || at - t >= REPEAT_WINDOW_MS;
    });
    if (fresh.length) return fresh[randInt(this.rng, fresh.length)];
    return g.items.reduce((a, b) => ((this.recent.get(a.id) ?? 0) <= (this.recent.get(b.id) ?? 0) ? a : b));
  }
}
