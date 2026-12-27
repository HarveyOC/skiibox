// Live data for SKIIFAX: BBC RSS feeds, Open-Meteo weather and ESPN football. All free, no keys.

import type { Town as Place, TownMatch } from '@skiibox/shared';

export type GetText = (url: string) => Promise<string>;

export const fetchText: GetText = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.text();
};

// ---- News and sport ----

export interface Story {
  title: string;
  summary: string;
  published: number | null;
}

export const FEEDS = {
  top: 'https://feeds.bbci.co.uk/news/rss.xml',
  uk: 'https://feeds.bbci.co.uk/news/uk/rss.xml',
  world: 'https://feeds.bbci.co.uk/news/world/rss.xml',
  sport: 'https://feeds.bbci.co.uk/sport/rss.xml',
  football: 'https://feeds.bbci.co.uk/sport/football/rss.xml',
} as const;
export type FeedName = keyof typeof FEEDS;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(s: string): string {
  return s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}

/** Plain text using characters the teletext font has. */
export function plain(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseFeed(xml: string): Story[] {
  const seen = new Set<string>();
  const out: Story[] = [];
  for (const [, item] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)) {
    const tag = (name: string) => {
      const m = item.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`));
      if (!m) return '';
      const cdata = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
      return decode(cdata ? cdata[1] : m[1]).trim();
    };
    // Feeds also carry adverts for iPlayer, Sounds and the BBC apps.
    if (!/bbc\.(co\.uk|com)\/(news|sport)\//.test(tag('link'))) continue;
    const title = plain(tag('title'));
    if (!title || seen.has(title)) continue;
    seen.add(title);
    const published = Date.parse(tag('pubDate'));
    out.push({ title, summary: plain(tag('description').replace(/<[^>]+>/g, '')), published: Number.isNaN(published) ? null : published });
  }
  return out;
}

// ---- Weather ----

export interface CityWeather {
  place: Place;
  temp: number;
  code: number;
}

export interface DayWeather {
  /** YYYY-MM-DD */
  date: string;
  code: number;
  max: number;
  min: number;
  rain: number | null;
  wind: number;
}

export const CITIES: Place[] = [
  { name: 'Inverness', lat: 57.48, lon: -4.22 },
  { name: 'Aberdeen', lat: 57.15, lon: -2.09 },
  { name: 'Glasgow', lat: 55.86, lon: -4.25 },
  { name: 'Edinburgh', lat: 55.95, lon: -3.19 },
  { name: 'Belfast', lat: 54.6, lon: -5.93 },
  { name: 'Newcastle', lat: 54.98, lon: -1.61 },
  { name: 'Leeds', lat: 53.8, lon: -1.55 },
  { name: 'Manchester', lat: 53.48, lon: -2.24 },
  { name: 'Birmingham', lat: 52.48, lon: -1.9 },
  { name: 'Norwich', lat: 52.63, lon: 1.3 },
  { name: 'Cardiff', lat: 51.48, lon: -3.18 },
  { name: 'Bristol', lat: 51.45, lon: -2.59 },
  { name: 'London', lat: 51.51, lon: -0.13 },
  { name: 'Southampton', lat: 50.9, lon: -1.4 },
  { name: 'Plymouth', lat: 50.38, lon: -4.14 },
];

export const DEFAULT_PLACE: Place = CITIES.find((c) => c.name === 'London')!;

const METEO = 'https://api.open-meteo.com/v1/forecast';

export const citiesUrl = `${METEO}?latitude=${CITIES.map((c) => c.lat)}&longitude=${CITIES.map((c) => c.lon)}&current=temperature_2m,weather_code`;

export const forecastUrl = (p: Place) =>
  `${METEO}?latitude=${p.lat}&longitude=${p.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max&wind_speed_unit=mph&timezone=auto&forecast_days=5`;

export function parseCities(json: string): CityWeather[] {
  const list = JSON.parse(json) as { current: { temperature_2m: number; weather_code: number } }[];
  return list.map((r, i) => ({ place: CITIES[i], temp: Math.round(r.current.temperature_2m), code: r.current.weather_code }));
}

export function parseForecast(json: string): DayWeather[] {
  const d = (JSON.parse(json) as { daily: Record<string, (number | null)[]> & { time: string[] } }).daily;
  return d.time.map((date, i) => ({
    date,
    code: d.weather_code[i]!,
    max: Math.round(d.temperature_2m_max[i]!),
    min: Math.round(d.temperature_2m_min[i]!),
    rain: d.precipitation_probability_max[i],
    wind: Math.round(d.wind_speed_10m_max[i]!),
  }));
}

export const townsUrl = (name: string) => `https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&name=${encodeURIComponent(name)}`;

export function parseTowns(json: string): TownMatch[] {
  // There's no "results" at all when nothing matches.
  const r = JSON.parse(json) as { results?: { name: string; latitude: number; longitude: number; admin1?: string; admin2?: string; country?: string }[] };
  return (r.results ?? []).map((t) => ({
    name: plain(t.name),
    lat: t.latitude,
    lon: t.longitude,
    region: [...new Set([t.admin2, t.admin1, t.country].filter((x): x is string => !!x && x !== t.name))].join(', '),
  }));
}

/** WMO weather codes, as Open-Meteo uses them. */
export function weatherWord(code: number): string {
  if (code === 0) return 'Clear';
  if (code === 1) return 'Fair';
  if (code === 2) return 'Some cloud';
  if (code === 3) return 'Cloudy';
  if (code <= 48) return 'Fog';
  if (code <= 57) return 'Drizzle';
  if (code === 66 || code === 67) return 'Icy rain';
  if (code <= 63) return 'Rain';
  if (code <= 65) return 'Heavy rain';
  if (code <= 77) return 'Snow';
  if (code <= 82) return 'Showers';
  if (code <= 86) return 'Snow shower';
  return 'Thunder';
}

// ---- Football ----

export interface Match {
  kickOff: number;
  state: 'pre' | 'in' | 'post';
  /** "FT", "HT", minutes played such as "67'" or "90+4", or "Off". */
  detail: string;
  home: string;
  away: string;
  homeScore: string;
  awayScore: string;
}

export interface TableRow {
  position: number;
  team: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalDifference: number;
  points: number;
}

const ESPN = 'https://site.api.espn.com/apis';
const DAY = 24 * 60 * 60 * 1000;

/** The scoreboard takes a day or a month, not a range, so this asks for each month the window touches. */
export function matchMonths(now: number): string[] {
  const month = (t: number) => new Date(t).toISOString().slice(0, 7).replace('-', '');
  return [...new Set([month(now - 7 * DAY), month(now + 14 * DAY)])];
}
export const matchesUrl = (month: string) => `${ESPN}/site/v2/sports/soccer/eng.1/scoreboard?dates=${month}&limit=200`;
/** Last week's matches and the next two weeks', in order. */
export const nearby = (matches: Match[], now: number) => matches.filter((m) => m.kickOff > now - 7 * DAY && m.kickOff < now + 14 * DAY).sort((a, b) => a.kickOff - b.kickOff);

export const tableUrl = `${ESPN}/v2/sports/soccer/eng.1/standings`;

export function parseMatches(json: string): Match[] {
  const r = JSON.parse(json) as {
    events: {
      date: string;
      status: { type: { state: Match['state']; name: string; shortDetail: string } };
      competitions: { competitors: { homeAway: 'home' | 'away'; score?: string; team: { shortDisplayName: string } }[] }[];
    }[];
  };
  return r.events.map((e) => {
      const side = (s: 'home' | 'away') => e.competitions[0].competitors.find((c) => c.homeAway === s)!;
      const { state, name, shortDetail } = e.status.type;
      const off = /POSTPONED|CANCEL|ABANDONED/.test(name);
      return {
        kickOff: Date.parse(e.date),
        state,
        // "90'+4'" has to fit in four characters.
        detail: off ? 'Off' : shortDetail.length > 4 ? shortDetail.replace(/'/g, '') : shortDetail,
        home: plain(side('home').team.shortDisplayName),
        away: plain(side('away').team.shortDisplayName),
        homeScore: off ? '' : side('home').score ?? '',
        awayScore: off ? '' : side('away').score ?? '',
      };
    });
}

export function parseTable(json: string): TableRow[] {
  const r = JSON.parse(json) as { children: { standings: { entries: { team: { shortDisplayName: string }; stats: { name: string; value: number }[] }[] } }[] };
  return r.children[0].standings.entries
    .map((e) => {
      const stat = (name: string) => e.stats.find((s) => s.name === name)?.value ?? 0;
      return {
        position: stat('rank'),
        team: plain(e.team.shortDisplayName),
        played: stat('gamesPlayed'),
        won: stat('wins'),
        drawn: stat('ties'),
        lost: stat('losses'),
        goalDifference: stat('pointDifferential'),
        points: stat('points'),
      };
    })
    .sort((a, b) => a.position - b.position);
}
