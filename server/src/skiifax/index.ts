import type { SkiifaxPage, Town, TownMatch } from '@skiibox/shared';
import { buildPages } from './pages.js';
import * as src from './sources.js';

const MIN = 60_000;
/** Older than this, a page says it isn't available rather than show old news. */
const MAX_AGE = 6 * 60 * MIN;
const RETRY = MIN;

interface Entry {
  data: unknown;
  /** When data arrived, or 0 if it never has. */
  at: number;
  next: number;
  loading?: Promise<void>;
}

/** Fetches a source only when someone opens SKIIFAX, and keeps it for a while so every TV shares it. */
export class Skiifax {
  private cache = new Map<string, Entry>();

  constructor(
    private timeZone: string,
    private warn: (msg: string) => void,
    private get: src.GetText = src.fetchText,
    private now: () => number = Date.now,
  ) {}

  private async load<T>(key: string, url: string, ttl: number, parse: (body: string) => T): Promise<T | null> {
    let e = this.cache.get(key);
    if (!e) this.cache.set(key, (e = { data: null, at: 0, next: 0 }));
    const entry = e;
    if (this.now() >= entry.next)
      entry.loading ??= this.get(url)
        .then((body) => {
          entry.data = parse(body);
          entry.at = this.now();
          entry.next = this.now() + ttl;
        })
        .catch((err: Error) => {
          this.warn(`SKIIFAX: couldn't load ${key}: ${err.message}`);
          entry.next = this.now() + RETRY;
        })
        .finally(() => (entry.loading = undefined));
    await entry.loading;
    return entry.at && this.now() - entry.at < MAX_AGE ? (entry.data as T) : null;
  }

  private async matches(): Promise<src.Match[] | null> {
    const months = await Promise.all(src.matchMonths(this.now()).map((m) => this.load(`matches ${m}`, src.matchesUrl(m), MIN, src.parseMatches)));
    const got = months.filter((m) => m !== null);
    return got.length ? src.nearby(got.flat(), this.now()) : null;
  }

  async towns(name: string): Promise<TownMatch[]> {
    return src.parseTowns(await this.get(src.townsUrl(name)));
  }

  async pages(place: Town): Promise<SkiifaxPage[]> {
    const feed = (name: src.FeedName) => this.load(name, src.FEEDS[name], 5 * MIN, src.parseFeed);
    const [top, uk, world, sport, football, cities, forecast, matches, table] = await Promise.all([
      feed('top'),
      feed('uk'),
      feed('world'),
      feed('sport'),
      feed('football'),
      this.load('cities', src.citiesUrl, 15 * MIN, src.parseCities),
      this.load(`forecast ${place.lat},${place.lon}`, src.forecastUrl(place), 30 * MIN, src.parseForecast),
      this.matches(),
      this.load('table', src.tableUrl, 10 * MIN, src.parseTable),
    ]);
    return buildPages({ feeds: { top, uk, world, sport, football }, cities, place, forecast, matches, table }, this.timeZone);
  }
}
