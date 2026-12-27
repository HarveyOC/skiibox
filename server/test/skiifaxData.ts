// Stand-ins for the live SKIIFAX sources, in the shapes they return.
import { CITIES } from '../src/skiifax/sources.js';

export const NOW = Date.UTC(2026, 11, 27, 16, 50);
const DAY = 86_400_000;

const HEADLINES = [
  ['Storm warnings issued as heavy rain sweeps across the country', 'Forecasters say up to 80mm could fall on high ground, with trains and ferries facing delays.'],
  ['Rail fares to be frozen for second year', 'The transport secretary says passengers will save &#163;300 on some season tickets.'],
  ['Museum reopens after ‘remarkable’ five-year restoration', 'Thousands queued from dawn to see the restored Victorian galleries.'],
  ['Scientists find new species of deep-sea octopus', 'The pale animal was filmed more than 3,000 metres down.'],
  ['High street sales rise in run-up to Christmas', 'Shops report their best December for six years, helped by late buyers.'],
  ['Village wins battle to save its last pub', 'Residents raised the money in eleven weeks.'],
  ['Lighthouse keeper&apos;s diaries go on display', 'The notebooks cover forty winters at sea.'],
  ['Record number of wild beavers counted', 'Conservationists say the animals are spreading along rivers.'],
  ['Choir of 2,000 sings in the new year early', 'Singers travelled from across Europe to take part.'],
  ['A tenth story that does not fit', 'It should be left out.'],
];

export const rss = (path: string) => `<?xml version="1.0"?><rss><channel><title><![CDATA[BBC]]></title>
<item><title><![CDATA[Get the BBC News app]]></title><description>Advert</description><link>https://www.bbc.co.uk/iplayer/x</link></item>
${HEADLINES.map(
  ([t, d], i) => `<item><title>${i % 2 ? t : `<![CDATA[${t}]]>`}</title><description>${d}</description><link>https://www.bbc.co.uk/${path}/articles/${i}?at_medium=RSS</link><pubDate>Sun, 27 Dec 2026 1${i % 7}:05:00 GMT</pubDate></item>`,
).join('\n')}</channel></rss>`;

const TEAMS = ['Arsenal', 'Man City', 'Liverpool', 'Aston Villa', 'Chelsea', 'Newcastle', 'Tottenham', 'Man United', 'Brighton', 'Nottm Forest', 'Bournemouth', 'Brentford', 'Fulham', 'Crystal Palace', 'Everton', 'West Ham', 'Leeds', 'Sunderland', 'Wolves', 'Burnley'];

const event = (t: number, h: number, state: string, shortDetail: string, score = ['0', '0']) => ({
  date: new Date(t).toISOString(),
  status: { type: { state, shortDetail, name: shortDetail === 'Postponed' ? 'STATUS_POSTPONED' : 'STATUS_OTHER' } },
  competitions: [{ competitors: [{ homeAway: 'home', score: score[0], team: { shortDisplayName: TEAMS[h] } }, { homeAway: 'away', score: score[1], team: { shortDisplayName: TEAMS[h + 1] } }] }],
});

const matches = {
  events: [
    ...[0, 2, 4, 6, 8].map((h, i) => event(NOW - DAY - i * 9e6, h, 'post', 'FT', [String(i), '1'])),
    event(NOW - 2 * DAY, 14, 'post', 'Postponed'),
    event(NOW - 80 * 60_000, 10, 'in', "67'", ['2', '2']),
    ...Array.from({ length: 20 }, (_, i) => event(NOW + (1 + Math.floor(i / 5)) * DAY, (i * 2) % 20, 'pre', '1/3 - 3:00 PM')),
  ],
};

const table = {
  children: [{ standings: { entries: TEAMS.map((t, i) => ({ team: { shortDisplayName: t }, stats: Object.entries({ rank: i + 1, gamesPlayed: 18, wins: 14 - (i >> 1), ties: 3, losses: 1 + (i >> 1), pointDifferential: 28 - i * 3, points: 45 - i * 2 }).map(([name, value]) => ({ name, value })) })) } }],
};

export async function fakeSources(url: string): Promise<string> {
  const u = new URL(url);
  if (u.host === 'feeds.bbci.co.uk') return rss(u.pathname.startsWith('/sport') ? 'sport' : 'news');
  if (u.host === 'site.api.espn.com') {
    if (u.pathname.endsWith('standings')) return JSON.stringify(table);
    const month = u.searchParams.get('dates')!;
    if (!/^\d{6}$/.test(month)) throw new Error('400');
    return JSON.stringify({ events: matches.events.filter((e) => e.date.slice(0, 7).replace('-', '') === month) });
  }
  if (u.host === 'geocoding-api.open-meteo.com')
    return JSON.stringify(
      u.searchParams.get('name') === 'Perth'
        ? { results: [{ name: 'Perth', latitude: -31.95, longitude: 115.86, admin1: 'Western Australia', country: 'Australia' }, { name: 'Perth', latitude: 56.4, longitude: -3.43, admin1: 'Scotland', admin2: 'Perth and Kinross', country: 'United Kingdom' }] }
        : { generationtime_ms: 0.4 },
    );
  if (u.searchParams.has('current')) return JSON.stringify(CITIES.map((_, i) => ({ current: { temperature_2m: 3.6 + i / 2, weather_code: [0, 2, 3, 61, 80, 45, 71][i % 7] } })));
  return JSON.stringify({
    daily: {
      time: [0, 1, 2, 3, 4].map((d) => new Date(NOW + d * DAY).toISOString().slice(0, 10)),
      weather_code: [61, 3, 2, 80, 71],
      temperature_2m_max: [9.4, 7, 6, 8, 2],
      temperature_2m_min: [4, 2, -1.2, 3, -3],
      precipitation_probability_max: [90, 20, 5, 65, null],
      wind_speed_10m_max: [24, 12, 8, 19, 11],
    },
  });
}
