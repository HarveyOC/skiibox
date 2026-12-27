import type { BreakSettings, ChannelConfig, FilmPart, Ident } from '@skiibox/shared';
import type { NewScheduleRow } from '../db.js';
import { filmBreakPoints, nextMark, planBreak } from './breaks.js';
import { Picker, type Choice } from './picker.js';
import { type ChannelEvent, type Interval, planChannel, poolKey } from './plan.js';
import { randInt } from './rng.js';
import { DAY, fitsWindow, MIN, type Tz } from './time.js';
import { type BuildState, emptyState, type EngineItem, type Group, type Rng } from './types.js';

export interface BuildInput {
  cfg: ChannelConfig;
  /** The channel's main content. */
  groups: Group[];
  /** Content for time slots, marathons and swaps, by pool key (see poolKey). */
  pools?: Map<string, Group[]>;
  ads: EngineItem[];
  idents: Ident[];
  state: BuildState;
  recent: Map<string, number>;
  from: number;
  until: number;
  rng: Rng;
  tz: Tz;
}

/** How long a standby card runs while nothing can air, before trying again. */
const STANDBY_STEP = 15;
/** Longest break expected between a programme and the slot or marathon after it. */
const MAX_BREAK_MS = 60 * MIN;

/** Generates contiguous schedule rows from `from` until at least `until`. */
export function buildSchedule(input: BuildInput): NewScheduleRow[] {
  return new Builder(input).run();
}

class Builder {
  private rows: NewScheduleRow[] = [];
  private t: number;
  private state: BuildState;
  private done: Set<string>;
  private offline: Interval[];
  private swaps: { start: number; end: number; pool: string }[];
  private events: ChannelEvent[];
  private main: Picker;
  private subs = new Map<string, Picker>();
  /** The programme that aired last, which can't air again straight after. */
  private last: string | null = null;

  constructor(private input: BuildInput) {
    const { cfg, from, until, tz } = input;
    this.t = from;
    this.state = input.state;
    this.state.subs ??= {};
    // Gentle slots and marathons that started under the previous programme still run.
    const eventsFrom = this.state.at > 0 ? Math.min(this.state.at, from) : from;
    this.done = new Set(this.state.done.filter((k) => Number(k.split('@')[1]) >= eventsFrom - 2 * DAY));
    const plan = planChannel(cfg, tz, eventsFrom, until + DAY);
    this.offline = plan.offline;
    this.swaps = plan.swaps;
    this.events = plan.events.filter((e) => !this.done.has(e.key));
    this.main = new Picker(cfg, input.groups, this.state.main, input.rng, input.recent, tz);
    let lastAt = -Infinity;
    for (const [id, at] of input.recent) if (at > lastAt) [this.last, lastAt] = [id, at];
  }

  private sub(pool: string, sortMode: ChannelConfig['sortMode']): Picker {
    let p = this.subs.get(pool);
    if (!p) {
      const { cfg, rng, recent, tz } = this.input;
      const groups = this.input.pools?.get(pool) ?? [];
      p = new Picker({ ...cfg, sortMode, alternate: undefined }, groups, (this.state.subs[pool] ??= emptyState()), rng, recent, tz);
      this.subs.set(pool, p);
    }
    return p;
  }

  // ---- Time boundaries ----

  private offlineAt(t: number) {
    return this.offline.find((o) => o.start <= t && t < o.end);
  }

  private swapAt(t: number) {
    return this.swaps.find((s) => s.start <= t && t < s.end);
  }

  /** Programmes must end by the next off-air time or content swap change. */
  private nextFitStop(t: number): number {
    let stop = Infinity;
    for (const o of this.offline) if (o.start > t) stop = Math.min(stop, o.start);
    for (const s of this.swaps) {
      if (s.start > t) stop = Math.min(stop, s.start);
      if (s.end > t) stop = Math.min(stop, s.end);
    }
    return stop;
  }

  /** Anything airing is cut off here: off air, or a hard-start slot or marathon. */
  private nextHardStop(t: number, except?: ChannelEvent): number {
    let stop = Infinity;
    for (const o of this.offline) if (o.start > t) stop = Math.min(stop, o.start);
    for (const e of this.events) if (e !== except && e.hard && e.start > t && !this.done.has(e.key)) stop = Math.min(stop, e.start);
    return stop;
  }

  private nextEventStart(t: number): number {
    const e = this.events.find((x) => x.start > t && !this.done.has(x.key));
    return e ? e.start : Infinity;
  }

  // ---- No repeats ----

  /**
   * Picks a programme that differs from the one before it, and from a fixed one booked straight after.
   * A repeat only airs when the alternative is nothing at all.
   */
  private pick(picker: Picker, maxMs = Infinity, own?: ChannelEvent): Choice | null {
    const last = new Set(this.last ? [this.last] : []);
    const booked = this.bookedNext(own);
    return (
      (booked && picker.next(this.t, maxMs, new Set([...last, booked]))) ||
      picker.next(this.t, maxMs, last) ||
      picker.next(this.t, maxMs)
    );
  }

  /** The item the next slot or marathon is certain to open with, if it could follow the coming programme. */
  private bookedNext(own?: ChannelEvent): string | null {
    const ev = this.events.find((e) => e !== own && e.start > this.t && !this.done.has(e.key));
    if (!ev) return null;
    const pool = ev.type === 'slot' ? poolKey.slot(ev.slot.id) : poolKey.marathon(ev.marathon.id);
    const items = (this.input.pools?.get(pool) ?? []).flatMap((g) => g.items);
    const start = ev.type === 'marathon' && ev.marathon.startFrom === 'episode' ? ev.marathon.startEpisodeId : undefined;
    const item = items.find((i) => i.id === start) ?? (items.every((i) => i.id === items[0].id) ? items[0] : undefined);
    return item && this.t + item.runtimeMs + MAX_BREAK_MS * (1 + this.filmBreaks) >= ev.start ? item.id : null;
  }

  // ---- Rows ----

  private push(r: NewScheduleRow) {
    this.rows.push(r);
    this.t = r.end;
  }

  private filler(kind: 'standby' | 'offline', until: number) {
    if (until <= this.t) return;
    this.push({
      kind,
      start: this.t,
      end: until,
      jellyfinId: null,
      mediaFile: null,
      title: kind === 'offline' ? 'Off air' : 'Standby',
      seriesName: null,
      season: null,
      episode: null,
      groupKey: null,
      state: null,
    });
  }

  /** Ad breaks wanted during each film: none when breaks are off or there are no ads to show. */
  private get filmBreaks() {
    const { cfg, ads } = this.input;
    return cfg.breaks.enabled && ads.length ? (cfg.breaks.filmBreaks ?? 0) : 0;
  }

  /**
   * Splits a film around its ad breaks, or returns null to play it straight through. Breaks make it run
   * longer, so if it would miss `fit` or its own hours, it gets fewer.
   */
  private splitFilm(c: Choice, fit: number) {
    const { item, group } = c;
    if (item.type !== 'Movie' || !item.chapters?.length) return null;
    for (let n = this.filmBreaks; n > 0; n--) {
      const points = filmBreakPoints(item.runtimeMs, item.chapters, n);
      if (!points.length) continue;
      const deck = { ids: this.state.adDeck ?? [] };
      const parts: { offsetMs: number; start: number; end: number; after: NewScheduleRow[] }[] = [];
      let t = this.t;
      let offsetMs = 0;
      for (const next of [...points, item.runtimeMs]) {
        const end = t + next - offsetMs;
        const after = next < item.runtimeMs ? planBreak(end, this.input.cfg.breaks, this.input.idents, this.input.ads, this.input.rng, deck) : [];
        parts.push({ offsetMs, start: t, end, after });
        t = after.length ? after[after.length - 1].end : end;
        offsetMs = next;
      }
      if (t > fit || (group.hours && !fitsWindow(this.input.tz, group.hours, this.t, t - this.t))) continue;
      return { parts, end: t, deck: deck.ids };
    }
    return null;
  }

  /** Airs a programme and the break after it, both cut short at `stop`. Ad breaks during a film never push it past `fit`. */
  private programme(c: Choice, stop: number, fit = stop) {
    let start = this.t;
    this.state.at = start;
    this.last = c.item.id;
    const film = this.splitFilm(c, Math.min(stop, fit));
    if (film) {
      const whole = { runtimeMs: c.item.runtimeMs, start, end: film.end };
      // These count as ad breaks, so the minimum gap starts again from the last one.
      this.state.adDeck = film.deck;
      this.state.gap = { ms: 0, count: 0 };
      for (const p of film.parts) {
        this.programmeRow(c, p.end, { offsetMs: p.offsetMs, ...whole });
        for (const r of p.after) this.push(r);
        start = p.start;
      }
    } else this.programmeRow(c, Math.min(start + c.item.runtimeMs, stop));
    const row = this.rows[this.rows.length - 1];
    this.breakAfter(start, stop);
    // The next build carries on after this programme's break, so it needs the ads and minimum gap as they stand now.
    row.state = structuredClone({ ...this.state, done: [...this.done] });
  }

  private programmeRow(c: Choice, end: number, part?: FilmPart) {
    this.push({
      kind: 'programme',
      start: this.t,
      end,
      jellyfinId: c.item.id,
      mediaFile: null,
      title: c.item.name,
      seriesName: c.item.seriesName,
      season: c.item.season,
      episode: c.item.episode,
      groupKey: c.group.key,
      state: null,
      ...(part ? { part } : {}),
    });
  }

  /** The break after a programme that ran, or last resumed, at `start`. */
  private breakAfter(start: number, stop: number) {
    if (this.t >= stop) return;
    const breaks: BreakSettings = this.input.cfg.breaks;
    if (!breaks.enabled) return;
    // Minimum gap between ad breaks: until it's met, the next programme follows straight on.
    const gap = (this.state.gap ??= { ms: 0, count: 0 });
    gap.ms += this.t - start;
    gap.count += 1;
    const g = breaks.minGap;
    const mode = g?.mode ?? 'off';
    const timeOk = mode === 'off' || mode === 'programmes' || gap.ms >= g.minutes * 60_000;
    const countOk = mode === 'off' || mode === 'minutes' || gap.count >= g.programmes;
    if (!timeOk || !countOk) return;
    gap.ms = 0;
    gap.count = 0;
    const deck = { ids: this.state.adDeck ?? [] };
    const planned = planBreak(this.t, breaks, this.input.idents, this.input.ads, this.input.rng, deck);
    this.state.adDeck = deck.ids;
    for (const r of planned) {
      if (r.start >= stop) break;
      this.push({ ...r, end: Math.min(r.end, stop) });
    }
  }

  run(): NewScheduleRow[] {
    const { until } = this.input;
    if (this.main.empty && !this.input.cfg.timeSlots.length && !this.input.cfg.marathons.length && !this.swaps.length) return [];
    while (this.t < until) {
      const t = this.t;
      const off = this.offlineAt(t);
      if (off) {
        this.filler('offline', off.end);
        continue;
      }
      const ev = this.events.find((e) => !this.done.has(e.key) && e.start <= t);
      if (ev) {
        this.done.add(ev.key);
        if (ev.type === 'slot') this.runSlot(ev);
        else this.runMarathon(ev);
        continue;
      }
      const swap = this.swapAt(t);
      const picker = swap ? this.sub(swap.pool, this.input.cfg.sortMode) : this.main;
      const choice = this.pick(picker, this.nextFitStop(t) - t);
      if (!choice) {
        // Nothing can air now: standby until something changes.
        const stop = Math.min(this.nextFitStop(t), this.nextHardStop(t), this.nextEventStart(t), nextMark(t + 1, STANDBY_STEP));
        this.filler('standby', stop);
        continue;
      }
      this.programme(choice, this.nextHardStop(t), this.nextFitStop(t));
    }
    this.state.done = [...this.done];
    return this.rows;
  }

  private runSlot(ev: Extract<ChannelEvent, { type: 'slot' }>) {
    const s = ev.slot;
    const shows = s.content.every((c) => ['Series', 'Season', 'Episode'].includes(c.type));
    const picker = this.sub(poolKey.slot(s.id), shows ? 'cyclic' : 'random');
    if (ev.end === null) {
      const c = this.pick(picker, Infinity, ev);
      if (c) this.programme(c, this.nextHardStop(this.t, ev));
      return;
    }
    const end = ev.end;
    while (this.t < end && !this.offlineAt(this.t)) {
      const stop = Math.min(end, this.nextHardStop(this.t, ev));
      const c = this.pick(picker, stop - this.t, ev);
      if (!c) {
        this.filler('standby', stop);
        return;
      }
      this.programme(c, stop);
      if (this.t >= stop) return;
    }
  }

  private runMarathon(ev: Extract<ChannelEvent, { type: 'marathon' }>) {
    const m = ev.marathon;
    const pool = poolKey.marathon(m.id);
    const groups = this.input.pools?.get(pool) ?? [];
    const g = groups[0];
    if (!g || !g.items.length) return;
    const subState = (this.state.subs[pool] ??= emptyState());
    const mainHas = !!this.main.group(g.key);

    let pos: number;
    if (m.startFrom === 'episode') pos = Math.max(0, g.items.findIndex((i) => i.id === m.startEpisodeId));
    else if (m.startFrom === 'random') pos = randInt(this.input.rng, g.items.length);
    else pos = (mainHas ? this.state.main.positions[g.key] : undefined) ?? subState.positions[g.key] ?? 0;
    pos %= g.items.length;
    // The opening episode has only just aired: carry on from the one after.
    if (g.items[pos].id === this.last) pos = (pos + 1) % g.items.length;

    const stop = this.nextHardStop(ev.start, ev);
    const deadline = m.length.kind === 'minutes' ? ev.start + m.length.value * MIN : Infinity;
    const count = m.length.kind === 'episodes' ? Math.min(m.length.value, g.items.length) : g.items.length;
    for (let n = 0; n < count && this.t < stop; n++) {
      const item = g.items[pos];
      if (this.t + item.runtimeMs > deadline) break;
      pos = (pos + 1) % g.items.length;
      subState.positions[g.key] = pos;
      if (m.startFrom === 'last' && mainHas) this.state.main.positions[g.key] = pos;
      this.main.aired(item.id, this.t);
      this.programme({ group: g, item }, stop, deadline);
    }
  }
}
