import type { FastifyBaseLogger } from 'fastify';
import type { Store } from './db.js';
import { buildSchedule, dayKeyFor } from './engine/build.js';
import { REPEAT_WINDOW_MS } from './engine/picker.js';
import { emptyState, type Rng } from './engine/types.js';
import type { Jellyfin } from './jellyfin.js';
import { adsFor, loadAds, resolveGroups } from './library.js';

const DAY = 24 * 60 * 60 * 1000;

/** Builds and tops up every channel's schedule. One build per channel at a time. */
export class Scheduler {
  private queue = new Map<string, Promise<void>>();
  private timer: NodeJS.Timeout | null = null;
  private dayKey: (t: number) => string;

  constructor(
    private store: Store,
    private jf: Jellyfin,
    private log: FastifyBaseLogger,
    timeZone: string,
    private now: () => number = Date.now,
    private rng: Rng = Math.random,
  ) {
    this.dayKey = dayKeyFor(timeZone);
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
    const ch = this.store.getChannel(channelId);
    if (!ch) return;
    const now = this.now();
    if (!ch.enabled) {
      this.store.truncateFuture(channelId, now);
      return;
    }
    const settings = this.store.getSettings();
    const until = now + settings.buildDays * DAY;

    const [groups, ads] = await Promise.all([
      resolveGroups(this.jf, ch),
      ch.breaks.enabled ? loadAds(this.jf, settings.adsLibraryId) : Promise.resolve([]),
    ]);

    // Re-read after the awaits: the channel may have changed meanwhile, and truncation must
    // happen against the latest schedule.
    if (mode === 'rebuild') this.store.truncateFuture(channelId, now);
    const tail = this.store.scheduleTail(channelId);
    // If the server was down and the schedule ran out, start again from now.
    const from = tail && tail.end > now ? tail.end : now;
    if (from >= until) return;

    const rows = buildSchedule({
      cfg: ch,
      groups,
      ads: adsFor(ads, ch.breaks.adCategories),
      idents: ch.idents,
      state: tail?.state ?? emptyState(),
      recent: this.store.recentProgrammes(channelId, from - REPEAT_WINDOW_MS, from),
      from,
      until,
      rng: this.rng,
      dayKey: this.dayKey,
    });
    if (!rows.length) {
      this.log.warn({ channelId }, 'channel has no playable content');
      return;
    }
    this.store.appendSchedule(channelId, rows);
    this.log.info({ channelId, items: rows.length, until: new Date(rows[rows.length - 1].end).toISOString() }, 'schedule built');
  }
}
