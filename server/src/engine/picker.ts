import type { ChannelConfig } from '@skiibox/shared';
import { randInt, seeded, shuffle, weightedPick } from './rng.js';
import { fitsWindow, seasonalFactor, type Tz } from './time.js';
import type { EngineItem, EngineState, Group, Rng } from './types.js';

const DAY = 24 * 60 * 60 * 1000;
export const REPEAT_WINDOW_MS = 7 * DAY;
/** Tries before giving up on finding a programme that fits a gap. */
const FIT_TRIES = 6;

type Cfg = Pick<ChannelConfig, 'sortMode' | 'blockSize' | 'episodeStart' | 'balance' | 'maxMoviesPerDay' | 'alternate'>;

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
  private at = 0;
  /** Items that can't be picked this time, so nothing airs twice in a row. */
  private avoid: ReadonlySet<string> = new Set();
  /** Sort mode for the current pick: the channel's, or random for films when alternating. */
  private mode: Cfg['sortMode'] = 'random';

  /** Alternating shows and films: each side's groups. Null when the channel doesn't alternate. */
  private sides: { shows: Group[]; films: Group[] } | null = null;
  private all: Group[];

  constructor(
    private cfg: Cfg,
    private groups: Group[],
    public state: EngineState,
    private rng: Rng,
    private recent: Map<string, number>,
    private tz: Tz,
  ) {
    this.groups = groups.filter((g) => g.items.length > 0);
    if (cfg.alternate?.enabled) {
      // A film is a Jellyfin movie. A collection holding both is split in two, one part for each side.
      const shows: Group[] = [];
      const films: Group[] = [];
      for (const g of this.groups) {
        const f = g.items.filter((i) => i.type === 'Movie');
        if (f.length === g.items.length) films.push(g);
        else if (!f.length) shows.push(g);
        else {
          shows.push({ ...g, items: g.items.filter((i) => i.type !== 'Movie') });
          films.push({ ...g, key: `${g.key}#films`, items: f });
        }
      }
      if (shows.length && films.length) {
        this.sides = { shows, films };
        this.groups = [...shows, ...films];
      }
    }
    this.all = this.groups;
    this.byKey = new Map(this.groups.map((g) => [g.key, g]));
  }

  get empty() {
    return this.groups.length === 0;
  }

  group(key: string) {
    return this.byKey.get(key);
  }

  /**
   * Next programme at time `at`, or null if nothing can air then.
   * With `maxMs`, only a programme that ends within it is accepted. Items in `avoid` are never picked.
   */
  next(at: number, maxMs = Infinity, avoid: ReadonlySet<string> = new Set()): Choice | null {
    if (this.empty) return null;
    this.at = at;
    this.avoid = avoid;
    const s = this.state;
    const day = this.tz.dayKey(at);
    if (s.movies.day !== day) s.movies = { day, count: 0 };

    // Alternating: work from one side's groups at a time. Films stop for the day at the daily limit.
    let films = false;
    if (this.sides) {
      const alt = (s.alt ??= { films: false, left: this.cfg.alternate!.shows });
      const max = this.cfg.maxMoviesPerDay;
      if (alt.films && max != null && s.movies.count >= max) Object.assign(alt, { films: false, left: this.cfg.alternate!.shows });
      films = alt.films;
    }
    let pick = this.pickSide(at, maxMs, films);
    if (!pick && this.sides) {
      // Nothing on this side can air now: try the other, and start its turn.
      pick = this.pickSide(at, maxMs, !films);
      if (pick) Object.assign(s.alt!, { films: !films, left: films ? this.cfg.alternate!.shows : this.cfg.alternate!.films });
    }
    this.groups = this.all;
    if (!pick) return null;
    if (this.sides) {
      const alt = s.alt!;
      if (--alt.left <= 0) Object.assign(alt, { films: !alt.films, left: alt.films ? this.cfg.alternate!.shows : this.cfg.alternate!.films });
    }

    s.lastKey = pick.group.key;
    if (pick.group.kind === 'movie' || pick.item.type === 'Movie') s.movies.count++;
    this.recent.set(pick.item.id, at);
    return pick;
  }

  /** A programme from all groups, or with alternating on, from the shows (in the sort mode) or films (random). */
  private pickSide(at: number, maxMs: number, films: boolean): Choice | null {
    const s = this.state;
    if (this.sides) this.groups = films ? this.sides.films : this.sides.shows;
    this.mode = this.sides && films ? 'random' : this.cfg.sortMode;
    let pick: Choice | null = null;
    for (let i = 0; i < FIT_TRIES && !pick; i++) {
      const snap = structuredClone(s);
      const c = this.pickFor(at);
      if (!c) return null;
      if (c.item.runtimeMs <= maxMs) pick = c;
      else Object.assign(s, snap);
    }
    // Nothing from the normal rotation fits: any allowed item that does, without moving the rotation on.
    if (!pick) {
      const fits = this.groups.flatMap((group) =>
        this.allowedItems(group).filter((item) => item.runtimeMs <= maxMs).map((item) => ({ group, item })),
      );
      if (!fits.length) return null;
      pick = fits[randInt(this.rng, fits.length)];
    }
    return pick;
  }

  /** Notes an item aired outside the picker (marathons), for the repeat rule. */
  aired(id: string, at: number) {
    this.recent.set(id, at);
  }

  // ---- Restrict hours and seasons ----

  private allowed(g: Group, item: EngineItem): boolean {
    if (this.avoid.has(item.id)) return false;
    return !g.hours || fitsWindow(this.tz, g.hours, this.at, item.runtimeMs);
  }

  private allowedItems(g: Group): EngineItem[] {
    if (this.seasonWeight(g) <= 0) return [];
    return g.items.filter((i) => this.allowed(g, i));
  }

  private seasonWeight(g: Group): number {
    return g.seasonal ? seasonalFactor(g.seasonal, this.tz.date(this.at)) : 1;
  }

  /** Can this group air now? In-order modes need the next episode itself to fit its window. */
  private available(g: Group, inOrder: boolean): boolean {
    if (this.seasonWeight(g) <= 0) return false;
    if (inOrder) return this.allowed(g, g.items[this.position(g)]);
    return g.items.some((i) => this.allowed(g, i));
  }

  private pickFor(at: number): Choice | null {
    const s = this.state;
    const mode = this.mode;
    const inOrder = CYCLIC_MODES.has(mode);
    switch (mode) {
      case 'random': {
        const g = this.weighted(false, false);
        return g && { group: g, item: this.randomItem(g, at) };
      }
      case 'cyclic': {
        const g = this.weighted(false, true);
        return g && { group: g, item: this.inOrder(g) };
      }
      case 'blockShuffle':
      case 'blockCyclic': {
        let g = s.block ? this.byKey.get(s.block.key) : undefined;
        if (!g || !s.block || s.block.remaining <= 0 || !this.available(g, inOrder)) {
          g = this.weighted(true, inOrder) ?? undefined;
          if (!g) return null;
          const n = Math.max(2, this.cfg.blockSize || 2);
          s.block = { key: g.key, remaining: Math.min(n, g.items.length) };
        }
        s.block.remaining--;
        return { group: g, item: mode === 'blockShuffle' ? this.randomItem(g, at) : this.inOrder(g) };
      }
      case 'marathonShuffle': {
        let g = s.queue ? this.byKey.get(s.queue.key) : undefined;
        for (let guard = 0; guard < 10_000; guard++) {
          if (!g || !s.queue || s.queue.ids.length === 0 || !this.available(g, false)) {
            g = this.weighted(true, false) ?? undefined;
            if (!g) return null;
            s.queue = { key: g.key, ids: shuffle(g.items.map((i) => i.id), this.rng) };
          }
          const id = s.queue.ids.shift()!;
          if (this.avoid.has(id) && s.queue.ids.some((x) => !this.avoid.has(x))) {
            // Just aired: keep it for later in this run.
            s.queue.ids.push(id);
            continue;
          }
          const item = g.items.find((i) => i.id === id);
          if (item && this.allowed(g, item)) return { group: g, item };
        }
        return null;
      }
      case 'marathonCyclic': {
        let g = s.block ? this.byKey.get(s.block.key) : undefined;
        if (!g || !s.block || s.block.remaining <= 0 || !this.available(g, true)) {
          g = this.weighted(true, true) ?? undefined;
          if (!g) return null;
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
          if (!g || !this.movieAllowed(g) || !this.available(g, inOrder)) continue;
          return { group: g, item: mode === 'roundRobinShuffle' ? this.randomItem(g, at) : this.inOrder(g) };
        }
        // Every group is a movie over today's limit: ignore the limit rather than air nothing.
        const ok = this.groups.filter((g) => this.available(g, inOrder));
        if (!ok.length) return null;
        const g = ok[randInt(this.rng, ok.length)];
        return { group: g, item: mode === 'roundRobinShuffle' ? this.randomItem(g, at) : this.inOrder(g) };
      }
      case 'playlist': {
        let seq = this.playlistSequence();
        for (let guard = 0; guard <= seq.length * 2; guard++) {
          if (!s.playlist || s.playlist.idx >= seq.length) {
            s.playlist = { seed: Math.floor(this.rng() * 2 ** 31), idx: 0 };
            seq = this.playlistSequence();
          }
          const c = seq[s.playlist.idx++];
          if (this.seasonWeight(c.group) > 0 && this.allowed(c.group, c.item)) return c;
        }
        return null;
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

  /** Weighted group choice, honouring balance, seasons, restrict hours and the daily movie limit. */
  private weighted(preferChange: boolean, inOrder: boolean): Group | null {
    const ok = this.groups.filter((g) => this.available(g, inOrder));
    if (!ok.length) return null;
    let pool = ok.filter((g) => this.movieAllowed(g));
    if (pool.length === 0) pool = ok;
    if (preferChange && pool.length > 1) pool = pool.filter((g) => g.key !== this.state.lastKey);
    const balance = CYCLIC_MODES.has(this.mode) ? 'off' : this.cfg.balance;
    return weightedPick(
      pool,
      (g) => {
        const w = g.weight * this.seasonWeight(g);
        if (balance === 'count') return w * g.items.length;
        if (balance === 'runtime') return (w * g.items.reduce((a, i) => a + i.runtimeMs, 0)) / 3_600_000;
        return w;
      },
      this.rng,
    );
  }

  /**
   * Next in-order index for a group, stepping over an episode that just aired elsewhere (a marathon, say).
   * A new show's start point is fixed the first time it is asked.
   */
  position(g: Group): number {
    let pos = this.state.positions[g.key];
    if (pos === undefined) {
      pos = this.cfg.episodeStart === 'random' ? randInt(this.rng, g.items.length) : 0;
      this.state.positions[g.key] = pos;
    }
    pos %= g.items.length;
    for (let n = 0; n < g.items.length; n++) {
      const p = (pos + n) % g.items.length;
      if (!this.avoid.has(g.items[p].id)) return p;
    }
    return pos;
  }

  private inOrder(g: Group): EngineItem {
    const pos = this.position(g);
    this.state.positions[g.key] = (pos + 1) % g.items.length;
    return g.items[pos];
  }

  /** Random allowed item that hasn't aired in the last 7 days, or the one that aired longest ago. */
  private randomItem(g: Group, at: number): EngineItem {
    const items = this.allowedItems(g);
    const fresh = items.filter((i) => {
      const t = this.recent.get(i.id);
      return t === undefined || at - t >= REPEAT_WINDOW_MS;
    });
    if (fresh.length) return fresh[randInt(this.rng, fresh.length)];
    return items.reduce((a, b) => ((this.recent.get(a.id) ?? 0) <= (this.recent.get(b.id) ?? 0) ? a : b));
  }
}
