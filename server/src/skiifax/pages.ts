// Lays the live data out as SKIIFAX pages on a 40×25 grid.
import type { SkiifaxColour, SkiifaxPage, SkiifaxSubpage, SkiifaxText, Town as Place } from '@skiibox/shared';
import { type CityWeather, type DayWeather, type FeedName, type Match, type Story, type TableRow, weatherWord } from './sources.js';

export interface SkiifaxData {
  /** Null where a source couldn't be reached. */
  feeds: Record<FeedName, Story[] | null>;
  cities: CityWeather[] | null;
  place: Place;
  forecast: DayWeather[] | null;
  matches: Match[] | null;
  table: TableRow[] | null;
}

const WIDTH = 40;
const STORIES = 9;

// ---- Block graphics ----

const block = (bits: number) => String.fromCharCode(0xe000 + bits);

// Banner letters, one cell per dot. Five dot rows stretch over three text rows (nine pixels).
const FONT: Record<string, string[]> = {
  A: ['111', '101', '111', '101', '101'],
  B: ['110', '101', '110', '101', '110'],
  C: ['111', '100', '100', '100', '111'],
  D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '110', '100', '111'],
  F: ['111', '100', '110', '100', '100'],
  H: ['101', '101', '111', '101', '101'],
  I: ['1', '1', '1', '1', '1'],
  K: ['101', '101', '110', '101', '101'],
  L: ['100', '100', '100', '100', '111'],
  N: ['1001', '1101', '1011', '1001', '1001'],
  O: ['111', '101', '101', '101', '111'],
  P: ['111', '101', '111', '100', '100'],
  R: ['111', '101', '110', '101', '101'],
  S: ['111', '100', '111', '001', '111'],
  T: ['111', '010', '010', '010', '010'],
  U: ['101', '101', '101', '101', '111'],
  W: ['10001', '10001', '10101', '11011', '10001'],
  X: ['101', '101', '010', '101', '101'],
  ' ': ['00', '00', '00', '00', '00'],
};
const DOT_ROW = [0, 0, 1, 2, 2, 3, 3, 4, 4];

function banner(word: string, fg: SkiifaxColour, bg: SkiifaxColour): SkiifaxText[] {
  const dots = [0, 1, 2, 3, 4].map((y) => [...word].map((c) => FONT[c][y]).join('0'));
  return [0, 1, 2].map((r) => {
    let text = '';
    for (let x = 0; x < dots[0].length; x++) {
      let bits = 0;
      for (let y = 0; y < 3; y++) if (dots[DOT_ROW[r * 3 + y]][x] === '1') bits |= 3 << (y * 2);
      text += block(bits);
    }
    return { row: r + 1, col: 0, text: ` ${text}`.padEnd(WIDTH), fg, bg };
  });
}

// The UK from Natural Earth's outline (public domain), as two hex digits per cell.
const MAP = [
  '00000000203030110000000000000000',
  '00281e003e3f1f010000000000000000',
  '0000212a3f3f383c3c00000000000000',
  '0004022e3f3f3f3f1f00000000000000',
  '0000001e3f3f3f3f0100000000000000',
  '000000333f3f3f270000000000000000',
  '00000a2b173f3f3f3f10000000000000',
  '00203c12283f3f3f3f15000000000000',
  '283f3f3d0203293f3f3f100000000000',
  '02050f070000002f3f3f3f1400000000',
  '000000000000002a3f3f3f3500000000',
  '00000000002b3c3f3f3f3f3f00000000',
  '0000000000013f3f3f3f3f3f3f3f0000',
  '0000000020383f3f3f3f3f3f3f1f0000',
  '000000000a0b2f3f3f3f3f3f1f010000',
  '0000000000283c3e3f3f3f3f3f050000',
  '00000000203f3f030f0b030301000000',
  '00000008070101000000000000000000',
];
const MAP_ROW = 5;
const MAP_COL = 23;
const onMap = (p: Place) => ({
  row: MAP_ROW + Math.floor((58.95 - p.lat) / 0.5028),
  col: MAP_COL + Math.floor((p.lon + 8.3) / 0.7142),
});
const MAP_CITIES = ['Inverness', 'Glasgow', 'Belfast', 'Newcastle', 'Manchester', 'Birmingham', 'Norwich', 'Cardiff', 'London', 'Plymouth'];

// ---- Text ----

export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(' ')) {
    while (word.length > width) {
      if (line) lines.push(line);
      line = '';
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

/** Wraps to at most `max` lines, ending in "..." when cut short. */
function wrapTo(text: string, width: number, max: number): string[] {
  const lines = wrap(text, width);
  if (lines.length <= max) return lines;
  const last = lines[max - 1];
  return [...lines.slice(0, max - 1), `${last.slice(0, width - 3).trimEnd()}...`];
}

const sub = (text: SkiifaxText[], links: SkiifaxSubpage['links'] = []): SkiifaxSubpage => ({ text, links });
const unavailable = (what: string): SkiifaxText[] => [
  { row: 9, col: 1, text: `${what} not available`, fg: 'y', tall: true },
  { row: 12, col: 1, text: "SKIIFAX can't reach this service.", fg: 'w' },
  { row: 13, col: 1, text: 'It will try again shortly.', fg: 'w' },
];

// ---- News and sport ----

interface Section {
  page: number;
  feed: FeedName;
  word: string;
  title: string;
  fg: SkiifaxColour;
  bg: SkiifaxColour;
}

const SECTIONS: Section[] = [
  { page: 101, feed: 'top', word: 'NEWS', title: 'Top stories', fg: 'w', bg: 'r' },
  { page: 120, feed: 'uk', word: 'UK NEWS', title: 'UK news', fg: 'w', bg: 'r' },
  { page: 140, feed: 'world', word: 'WORLD', title: 'World news', fg: 'w', bg: 'r' },
  { page: 300, feed: 'sport', word: 'SPORT', title: 'Sport headlines', fg: 'y', bg: 'g' },
  { page: 320, feed: 'football', word: 'FOOTBALL', title: 'Football news', fg: 'y', bg: 'g' },
];

function sectionPages(s: Section, stories: Story[] | null, dates: Dates): SkiifaxPage[] {
  const top = banner(s.word, s.fg, s.bg);
  if (!stories?.length) return [{ number: s.page, subpages: [sub([...top, ...unavailable(s.title)])] }];
  const shown = stories.slice(0, STORIES);
  const list: SkiifaxText[] = [];
  const links: SkiifaxSubpage['links'] = [];
  shown.forEach((story, i) => {
    const row = 5 + i * 2;
    const page = s.page + 1 + i;
    wrapTo(story.title, 34, 2).forEach((text, j) => list.push({ row: row + j, col: 1, text, fg: i % 2 ? 'c' : 'w' }));
    list.push({ row, col: 36, text: String(page), fg: 'y' });
    links.push({ row, rows: 2, page });
  });
  const pages: SkiifaxPage[] = [{ number: s.page, subpages: [sub([...top, ...list], links)] }];
  shown.forEach((story, i) => {
    const text = [...top];
    let row = 5;
    for (const line of wrapTo(story.title, 38, 3)) {
      text.push({ row, col: 1, text: line, fg: 'y', tall: true });
      row += 2;
    }
    row++;
    for (const line of wrapTo(story.summary, 38, 20 - row)) text.push({ row: row++, col: 1, text: line, fg: 'w' });
    if (story.published) text.push({ row: row + 1, col: 1, text: `Published ${dates.time(story.published)} ${dates.day(story.published)}`, fg: 'c' });
    text.push({ row: 23, col: 1, text: i + 1 < shown.length ? `Next story ${s.page + 2 + i}` : `Headlines ${s.page}`, fg: 'y' });
    text.push({ row: 23, col: 30, text: s.page < 300 ? 'BBC News' : 'BBC Sport', fg: 'c' });
    pages.push({ number: s.page + 1 + i, subpages: [sub(text)] });
  });
  return pages;
}

// ---- Football ----

class Dates {
  constructor(private timeZone: string) {}
  time = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: this.timeZone });
  day = (t: number) => {
    const part = (o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString('en-GB', { ...o, timeZone: this.timeZone });
    return `${part({ weekday: 'short' })} ${part({ day: 'numeric' })} ${part({ month: 'short' }).slice(0, 3)}`;
  };
}

/** Groups matches under their day, over as many subpages as they need. */
function matchSubpages(title: string, matches: Match[] | null, empty: string, dates: Dates): SkiifaxSubpage[] {
  const head: SkiifaxText[] = [...banner('FOOTBALL', 'y', 'g'), { row: 4, col: 1, text: title, fg: 'g' }];
  if (!matches) return [sub([...head, ...unavailable('Football')])];
  if (!matches.length) return [sub([...head, { row: 9, col: 1, text: empty, fg: 'w' }])];
  const out: SkiifaxText[][] = [];
  let text: SkiifaxText[] = [];
  let row = 99;
  let day = '';
  for (const m of matches) {
    const d = dates.day(m.kickOff);
    // A day heading needs room for a match under it.
    if (row + (d === day ? 0 : 2) > 22) {
      text = [...head];
      out.push(text);
      row = 6;
      day = '';
    }
    if (d !== day) {
      if (row > 6) row++;
      text.push({ row: row++, col: 1, text: d, fg: 'c' });
      day = d;
    }
    const played = m.state !== 'pre' && m.homeScore !== '';
    const middle = played ? `${m.homeScore}-${m.awayScore}` : m.state === 'pre' ? dates.time(m.kickOff) : 'v';
    text.push({ row, col: 1, text: m.home.slice(0, 14).padStart(14), fg: 'w' });
    text.push({ row, col: 16, text: middle.padStart(middle.length < 3 ? 3 : 4).padEnd(5), fg: 'y' });
    text.push({ row, col: 22, text: m.away.slice(0, 14), fg: 'w' });
    if (m.state !== 'pre') text.push({ row, col: 36, text: m.detail.slice(0, 4), fg: m.state === 'in' ? 'g' : 'c' });
    row++;
  }
  return out.map((t) => sub(t));
}

function tablePage(table: TableRow[] | null): SkiifaxSubpage {
  if (!table?.length) return sub([...banner('FOOTBALL', 'y', 'g'), ...unavailable('League table')]);
  const line = (pos: string, team: string, ...n: string[]) =>
    `${pos.padStart(2)} ${team.slice(0, 14).padEnd(14)}${n.map((x, i) => x.padStart(i === 4 ? 5 : i === 5 ? 4 : 3)).join('')}`;
  return sub([
    // Twenty teams fill the page, so this one has a plain title.
    { row: 1, col: 0, text: ' PREMIER LEAGUE TABLE'.padEnd(WIDTH), fg: 'k', bg: 'g' },
    { row: 3, col: 1, text: line('', '', 'P', 'W', 'D', 'L', 'GD', 'Pts'), fg: 'g' },
    ...table.slice(0, 20).map(
      (t, i): SkiifaxText => ({
        row: 4 + i,
        col: 1,
        text: line(String(t.position), t.team, ...[t.played, t.won, t.drawn, t.lost].map(String), `${t.goalDifference > 0 ? '+' : ''}${t.goalDifference}`, String(t.points)),
        fg: i % 2 ? 'c' : 'w',
      }),
    ),
  ]);
}

// ---- Weather ----

const deg = (n: number) => `${n}°C`;

function mapPage(cities: CityWeather[] | null): SkiifaxSubpage {
  const head = banner('WEATHER', 'y', 'b');
  if (!cities) return sub([...head, ...unavailable('Weather')]);
  const text: SkiifaxText[] = [...head, { row: 5, col: 1, text: 'UK weather now', fg: 'y', tall: true }];
  MAP.forEach((hex, r) => text.push({ row: MAP_ROW + r, col: MAP_COL, text: hex.match(/../g)!.map((h) => (h === '00' ? ' ' : block(parseInt(h, 16)))).join(''), fg: 'g' }));
  let row = 8;
  for (const c of cities.filter((x) => MAP_CITIES.includes(x.place.name))) {
    const at = onMap(c.place);
    text.push({ row: at.row, col: at.col, text: String(c.temp).padStart(2), fg: 'k', bg: 'y' });
    text.push({ row, col: 1, text: c.place.name, fg: 'c' });
    text.push({ row: row++, col: 12, text: weatherWord(c.code), fg: 'w' });
  }
  text.push({ row: 23, col: 1, text: 'Forecast 401 Cities 402', fg: 'y' });
  text.push({ row: 23, col: 25, text: 'Open-Meteo.com', fg: 'c' });
  return sub(text);
}

function forecastPage(place: Place, days: DayWeather[] | null): SkiifaxSubpage {
  const head = banner('WEATHER', 'y', 'b');
  if (!days) return sub([...head, ...unavailable('Forecast')]);
  const text: SkiifaxText[] = [...head, { row: 5, col: 1, text: `${place.name} 5-day forecast`.slice(0, 38), fg: 'y', tall: true }];
  days.slice(0, 5).forEach((d, i) => {
    const row = 8 + i * 3;
    const name = new Date(`${d.date}T12:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
    text.push({ row, col: 1, text: i ? name : 'Today', fg: 'c' });
    text.push({ row, col: 12, text: weatherWord(d.code), fg: 'w' });
    text.push({ row, col: 27, text: `${deg(d.max)}`.padStart(5), fg: 'y' });
    text.push({ row, col: 33, text: `${deg(d.min)}`.padStart(5), fg: 'c' });
    text.push({ row: row + 1, col: 12, text: `${d.rain === null ? '' : `Rain ${d.rain}%  `}Wind ${d.wind}mph`, fg: 'g' });
  });
  text.push({ row: 23, col: 1, text: 'Data: Open-Meteo.com', fg: 'c' });
  return sub(text);
}

function citiesPage(cities: CityWeather[] | null): SkiifaxSubpage {
  const head = banner('WEATHER', 'y', 'b');
  if (!cities) return sub([...head, ...unavailable('Weather')]);
  return sub([
    ...head,
    { row: 5, col: 1, text: 'UK cities now', fg: 'y' },
    ...cities.flatMap((c, i): SkiifaxText[] => {
      const fg = i % 2 ? 'c' : 'w';
      return [
        { row: 7 + i, col: 1, text: c.place.name, fg },
        { row: 7 + i, col: 15, text: weatherWord(c.code), fg },
        { row: 7 + i, col: 33, text: deg(c.temp).padStart(5), fg: 'y' },
      ];
    }),
    { row: 23, col: 1, text: 'Data: Open-Meteo.com', fg: 'c' },
  ]);
}

// ---- Index ----

function indexPage(place: Place): SkiifaxSubpage {
  const text = banner('SKIIFAX', 'y', 'b');
  const links: SkiifaxSubpage['links'] = [];
  let row = 5;
  const group = (name: string, fg: SkiifaxColour, items: [string, number][]) => {
    text.push({ row: row++, col: 1, text: name, fg });
    for (const [label, page] of items) {
      text.push({ row, col: 3, text: `${label} `.padEnd(32, '.'), fg: 'w' });
      text.push({ row, col: 36, text: String(page), fg: 'y' });
      links.push({ row: row++, rows: 1, page });
    }
    row++;
  };
  const sections = (from: number, to: number) => SECTIONS.filter((s) => s.page >= from && s.page < to).map((s): [string, number] => [s.title, s.page]);
  group('NEWS', 'r', sections(100, 300));
  group('SPORT', 'g', [...sections(300, 400), ['Premier League results', 340], ['Premier League fixtures', 341], ['Premier League table', 342]]);
  group('WEATHER', 'c', [['UK weather map', 400], [`${place.name.slice(0, 16)} forecast`, 401], ['UK cities', 402]]);
  return sub(text, links);
}

export function buildPages(d: SkiifaxData, timeZone: string): SkiifaxPage[] {
  const dates = new Dates(timeZone);
  const started = d.matches && d.matches.filter((m) => m.state !== 'pre').sort((a, b) => dayStart(b) - dayStart(a) || a.kickOff - b.kickOff);
  const pages: SkiifaxPage[] = [
    { number: 100, subpages: [indexPage(d.place)] },
    ...SECTIONS.flatMap((s) => sectionPages(s, d.feeds[s.feed], dates)),
    { number: 340, subpages: matchSubpages('Premier League results', started, 'No matches in the last week.', dates) },
    { number: 341, subpages: matchSubpages('Premier League fixtures', d.matches && d.matches.filter((m) => m.state === 'pre'), 'No matches in the next two weeks.', dates) },
    { number: 342, subpages: [tablePage(d.table)] },
    { number: 400, subpages: [mapPage(d.cities)] },
    { number: 401, subpages: [forecastPage(d.place, d.forecast)] },
    { number: 402, subpages: [citiesPage(d.cities)] },
  ];
  return pages.sort((a, b) => a.number - b.number);
}

/** Matches kick off between noon and late evening UK time, so UTC days sort them well enough. */
const dayStart = (m: Match) => Math.floor(m.kickOff / 86_400_000);
