import { isDeepStrictEqual } from 'node:util';
import type { FastifyBaseLogger } from 'fastify';
import type { Store } from './db.js';
import { buildSchedule } from './engine/build.js';
import { REPEAT_WINDOW_MS } from './engine/picker.js';
import { poolKey } from './engine/plan.js';
import { tzFor, type Tz } from './engine/time.js';
import { type EngineItem, type Group, type Rng, toBuildState } from './engine/types.js';
import type { Ident } from '@skiibox/shared';
import type { Jellyfin } from './jellyfin.js';
import { adsFor, expandChannelCollections, loadAds, loadChapters, resolveSelections } from './library.js';

const DAY = 24 * 60 * 60 * 1000;

/** Builds and tops up every channel's schedule. One build per channel at a time. */
export class Scheduler {
  private queue = new Map<string, Promise<void>>();
  private timer: NodeJS.Timeout | null = null;
  private tz: Tz;

  /** Told which ads and idents a build used, so their loudness can be measured. */
  onMedia: (ads: EngineItem[], idents: Ident[]) => void = () => {};

  constructor(
    private store: Store,
    private jf: Jellyfin,
    private log: FastifyBaseLogger,
    timeZone: string,
    private now: () => number = Date.now,
    private rng: Rng = Math.random,
  ) {
    this.tz = tzFor(timeZone);
  }

  start(intervalMs: number) {
    void this.topUpAll();
    this.timer = setInterval(() => void this.topUpAll(), intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  async topUpAll() {
    this.store.pruneBefore(this.now() - REPEAT_WINDOW_MS);
    for (const c of this.store.listChannels()) await this.run(c.id, 'topup');
  }

  /** After an edit: keep what's airing now, rebuild from the next programme. */
  rebuild(channelId: string) {
    return this.run(channelId, 'rebuild');
  }

  /** Waits for any build in progress on a channel. */
  idle(channelId: string) {
    return this.queue.get(channelId) ?? Promise.resolve();
  }

  private run(channelId: string, mode: 'topup' | 'rebuild'): Promise<void> {
    const prev = this.queue.get(channelId) ?? Promise.resolve();
    const next = prev
      .then(() => this.build(channelId, mode))
      .catch((err) => this.log.error({ err, channelId }, 'schedule build failed'));
    this.queue.set(channelId, next);
    return next;
  }

  private async build(channelId: string, mode: 'topup' | 'rebuild') {
    const saved = this.store.getChannel(channelId);
    if (!saved) return;
    const ch = await expandChannelCollections(this.jf, saved);
    // An edit saved meanwhile wins; it has its own rebuild queued.
    if (!isDeepStrictEqual(ch, saved) && isDeepStrictEqual(this.store.getChannel(channelId), saved)) this.store.updateContent(channelId, ch);
    const now = this.now();
    if (!ch.enabled) {
      this.store.truncateFuture(channelId, now);
      return;
    }
    const settings = this.store.getSettings();
    const until = now + settings.buildDays * DAY;

    const [groups, ads] = await Promise.all([
      resolveSelections(this.jf, ch.content, ch.includeSpecials),
      ch.breaks.enabled ? loadAds(this.jf, settings.adsLibraryId) : Promise.resolve([]),
    ]);
    const channelAds = adsFor(ads, ch.breaks.adCategories);
    const pools = new Map<string, Group[]>();
    for (const s of ch.timeSlots) pools.set(poolKey.slot(s.id), await resolveSelections(this.jf, s.content, ch.includeSpecials));
    for (const m of ch.marathons) {
      // A marathon runs one show in broadcast order, even if several seasons were ticked.
      const gs = await resolveSelections(this.jf, m.content, ch.includeSpecials);
      const items = gs.flatMap((g) => g.items);
      if (gs.length) pools.set(poolKey.marathon(m.id), [{ ...gs[0], items }]);
    }
    for (const b of ch.blocks)
      if (b.kind === 'swap') pools.set(poolKey.swap(b.id), await resolveSelections(this.jf, b.content, ch.includeSpecials));

    if (ch.breaks.enabled && ch.breaks.filmBreaks && channelAds.length) await loadChapters(this.jf, [...groups, ...[...pools.values()].flat()]);

    // Re-read after the awaits: the channel may have changed meanwhile, and truncation must
    // happen against the latest schedule.
    if (mode === 'rebuild') this.store.truncateFuture(channelId, now);
    const tail = this.store.scheduleTail(channelId);
    // If the server was down and the schedule ran out, start again from now.
    const from = tail && tail.end > now ? tail.end : now;
    if (from >= until) return;

    if (ch.breaks.enabled) this.onMedia(channelAds, ch.idents);
    const rows = buildSchedule({
      cfg: ch,
      groups,
      pools,
      ads: channelAds,
      idents: ch.idents,
      state: toBuildState(tail?.state),
      recent: this.store.recentProgrammes(channelId, from - REPEAT_WINDOW_MS, from),
      from,
      until,
      rng: this.rng,
      tz: this.tz,
    });
    if (!rows.length) {
      this.log.warn({ channelId }, 'channel has no playable content');
      return;
    }
    this.store.appendSchedule(channelId, rows);
    this.log.info({ channelId, items: rows.length, until: new Date(rows[rows.length - 1].end).toISOString() }, 'schedule built');
  }
}
