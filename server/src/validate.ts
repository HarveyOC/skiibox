import { randomUUID } from 'node:crypto';
import type {
  Alignment,
  Balance,
  ChannelConfig,
  ContentSelection,
  HoursWindow,
  IdentPosition,
  Marathon,
  Repeat,
  ScheduleBlock,
  ScreenSettings,
  Settings,
  Theme,
  Town, UserPrefs,
  SortMode,
  TimeSlot,
} from '@skiibox/shared';

import { DEFAULT_SCREEN, PRESET_THEMES } from './themes.js';

export class ValidationError extends Error {}

const SORT_MODES: SortMode[] = [
  'random',
  'cyclic',
  'blockShuffle',
  'blockCyclic',
  'marathonShuffle',
  'marathonCyclic',
  'roundRobinShuffle',
  'roundRobinCyclic',
  'playlist',
];
const BALANCES: Balance[] = ['off', 'count', 'runtime'];
const ALIGNMENTS: Alignment[] = [0, 5, 15, 30, 60];
const IDENT_POSITIONS: IdentPosition[] = ['none', 'start', 'end', 'both'];

function oneOf<T>(v: unknown, allowed: T[], fallback: T, name: string): T {
  if (v === undefined) return fallback;
  if (!allowed.includes(v as T)) throw new ValidationError(`${name} must be one of ${allowed.join(', ')}`);
  return v as T;
}

function int(v: unknown, min: number, max: number, fallback: number, name: string): number {
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new ValidationError(`${name} must be a whole number from ${min} to ${max}`);
  return v;
}

function list(v: unknown, name: string): any[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new ValidationError(`${name} must be a list`);
  return v;
}

const id = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : randomUUID());

function hours(v: any, name: string): HoursWindow {
  if (!v || typeof v !== 'object') throw new ValidationError(`${name} needs start and end`);
  const start = int(v.start, 0, 1439, 0, `${name}.start`);
  const end = int(v.end, 0, 1439, 0, `${name}.end`);
  if (start === end) throw new ValidationError(`${name} start and end must differ`);
  return { start, end };
}

const MMDD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function content(v: unknown, name = 'content'): ContentSelection[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ValidationError(`${name} must be a list`);
  return v.map((s: any, i) => {
    if (!s || typeof s.itemId !== 'string' || typeof s.type !== 'string')
      throw new ValidationError(`${name}[${i}] needs itemId and type`);
    if (s.seasonal && !(MMDD.test(s.seasonal.from) && MMDD.test(s.seasonal.to)))
      throw new ValidationError(`${name}[${i}].seasonal dates must be MM-DD`);
    return {
      itemId: s.itemId,
      type: s.type,
      name: String(s.name ?? ''),
      ...(s.seriesId ? { seriesId: String(s.seriesId) } : {}),
      ...(s.seriesName ? { seriesName: String(s.seriesName) } : {}),
      weight: int(s.weight, 1, 100, 50, `${name}[${i}].weight`),
      ...(s.hours ? { hours: hours(s.hours, `${name}[${i}].hours`) } : {}),
      ...(s.seasonal ? { seasonal: { from: s.seasonal.from, to: s.seasonal.to } } : {}),
      ...(Array.isArray(s.collectionIds) && s.collectionIds.length ? { collectionIds: s.collectionIds.map(String) } : {}),
    };
  });
}

function days(v: unknown, name: string): number[] {
  const d = list(v, name).map((x) => int(x, 0, 6, 0, name));
  if (!d.length) throw new ValidationError(`${name}: pick at least one day`);
  return [...new Set(d)].sort();
}

function timeSlots(v: unknown): TimeSlot[] {
  return list(v, 'timeSlots').map((s, i) => {
    const n = `timeSlots[${i}]`;
    const time = int(s.time, 0, 1439, 0, `${n}.time`);
    if (time % 30 !== 0) throw new ValidationError(`${n} must start on the hour or half hour`);
    const c = content(s.content, `${n}.content`);
    if (!c.length) throw new ValidationError(`${n} needs content`);
    return {
      id: id(s.id),
      days: days(s.days, `${n}.days`),
      time,
      content: c,
      end: s.end === 'natural' || s.end === undefined ? 'natural' : int(s.end, 0, 1439, 0, `${n}.end`),
      start: oneOf(s.start, ['gentle', 'hard'], 'gentle', `${n}.start`),
    };
  });
}

function repeat(v: any, n: string): Repeat {
  const every = oneOf(v?.every, ['day', 'week', 'fortnight', 'month'] as Repeat['every'][], 'week', `${n}.every`);
  const r: Repeat = { every };
  if (every === 'week' || every === 'fortnight') r.weekday = int(v.weekday, 0, 6, 6, `${n}.weekday`);
  if (every === 'fortnight') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.anchor ?? '')) throw new ValidationError(`${n}.anchor must be a date (YYYY-MM-DD)`);
    r.anchor = v.anchor;
  }
  if (every === 'month') {
    r.monthMode = oneOf(v.monthMode, ['date', 'weekday'], 'date', `${n}.monthMode`);
    if (r.monthMode === 'date') r.day = int(v.day, 1, 31, 1, `${n}.day`);
    else {
      r.nth = int(v.nth, 1, 5, 1, `${n}.nth`);
      r.weekday = int(v.weekday, 0, 6, 6, `${n}.weekday`);
    }
  }
  return r;
}

function marathons(v: unknown): Marathon[] {
  return list(v, 'marathons').map((m, i) => {
    const n = `marathons[${i}]`;
    const c = content(m.content, `${n}.content`);
    if (!c.length) throw new ValidationError(`${n} needs a show`);
    const kind = oneOf(m.length?.kind, ['episodes', 'minutes'] as const as ('episodes' | 'minutes')[], 'episodes', `${n}.length.kind`);
    const startFrom = oneOf(m.startFrom, ['last', 'episode', 'random'] as Marathon['startFrom'][], 'last', `${n}.startFrom`);
    if (startFrom === 'episode' && typeof m.startEpisodeId !== 'string') throw new ValidationError(`${n}: choose the start episode`);
    return {
      id: id(m.id),
      content: c,
      time: int(m.time, 0, 1439, 0, `${n}.time`),
      repeat: repeat(m.repeat, `${n}.repeat`),
      length: { kind, value: int(m.length?.value, 1, kind === 'episodes' ? 1000 : 24 * 60, kind === 'episodes' ? 4 : 240, `${n}.length.value`) },
      startFrom,
      ...(startFrom === 'episode' ? { startEpisodeId: m.startEpisodeId } : {}),
    };
  });
}

function blocks(v: unknown): ScheduleBlock[] {
  return list(v, 'blocks').map((b, i) => {
    const n = `blocks[${i}]`;
    const kind = oneOf(b.kind, ['offline', 'swap'] as ScheduleBlock['kind'][], 'offline', `${n}.kind`);
    return {
      id: id(b.id),
      kind,
      day: int(b.day, 0, 6, 0, `${n}.day`),
      start: int(b.start, 0, 1439, 0, `${n}.start`),
      duration: int(b.duration, 15, 1440, 60, `${n}.duration`),
      content: kind === 'swap' ? content(b.content, `${n}.content`) : [],
    };
  });
}

const COLOUR = /^#[0-9a-fA-F]{6}$/;

function colour(v: unknown, fallback: string, name: string): string {
  if (v === undefined) return fallback;
  if (typeof v !== 'string' || !COLOUR.test(v)) throw new ValidationError(`${name} must be a colour like #1d48b8`);
  return v.toLowerCase();
}

function screen(v: any): ScreenSettings {
  const d = DEFAULT_SCREEN;
  const w = v?.watermark ?? {};
  const o = v?.overlayBumper ?? {};
  const c = v?.cue ?? {};
  const off = v?.offline ?? {};
  return {
    watermark: {
      corner: oneOf(w.corner, ['tl', 'tr', 'bl', 'br'] as ScreenSettings['watermark']['corner'][], d.watermark.corner, 'screen.watermark.corner'),
      size: int(w.size, 3, 20, d.watermark.size, 'screen.watermark.size'),
      opacity: int(w.opacity, 10, 100, d.watermark.opacity, 'screen.watermark.opacity'),
      showDuringIdents: !!w.showDuringIdents,
    },
    overlayBumper: {
      enabled: !!o.enabled,
      secondsBeforeEnd: int(o.secondsBeforeEnd, 10, 1800, d.overlayBumper.secondsBeforeEnd, 'screen.overlayBumper.secondsBeforeEnd'),
      showFor: int(o.showFor, 5, 120, d.overlayBumper.showFor, 'screen.overlayBumper.showFor'),
    },
    cue: {
      enabled: !!c.enabled,
      secondsBeforeEnd: int(c.secondsBeforeEnd, 3, 120, d.cue.secondsBeforeEnd, 'screen.cue.secondsBeforeEnd'),
      style: oneOf(c.style, ['ticker', 'image'] as ScreenSettings['cue']['style'][], d.cue.style, 'screen.cue.style'),
    },
    offline: {
      message: String(off.message ?? d.offline.message).slice(0, 200),
      background: off.background === undefined || off.background === 'random' ? 'random' : colour(off.background, '', 'screen.offline.background'),
      textColour: colour(off.textColour, d.offline.textColour, 'screen.offline.textColour'),
    },
  };
}

function theme(v: any, i: number): Theme {
  const n = `themes[${i}]`;
  if (!v || typeof v !== 'object') throw new ValidationError(`${n} is not a theme`);
  const name = String(v.name ?? '').trim();
  if (!name) throw new ValidationError(`${n} needs a name`);
  const base = PRESET_THEMES.find((t) => t.base === v.base) ?? PRESET_THEMES[0];
  const c = v.colours ?? {};
  const colours = {} as Theme['colours'];
  for (const k of Object.keys(base.colours) as (keyof Theme['colours'])[]) colours[k] = colour(c[k], base.colours[k], `${n}.colours.${k}`);
  const radius = Number(v.radius ?? base.radius);
  if (!(radius >= 0 && radius <= 2)) throw new ValidationError(`${n}.radius must be 0 to 2`);
  const bg = v.backgroundImage;
  if (bg != null && !(typeof bg === 'string' && bg.startsWith('/media/assets/'))) throw new ValidationError(`${n}.backgroundImage must be an upload`);
  const theId = id(v.id);
  if (PRESET_THEMES.some((p) => p.id === theId)) throw new ValidationError(`${n} can't replace a built-in theme`);
  return {
    id: theId,
    name: name.slice(0, 60),
    base: base.base,
    colours,
    font: String(v.font ?? base.font).replace(/[;{}<>]/g, '').slice(0, 120),
    radius,
    backgroundImage: bg ?? null,
  };
}

export function channelConfig(body: any): ChannelConfig {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected a JSON body');
  const name = String(body.name ?? '').trim();
  if (!name) throw new ValidationError('name is required');
  const b = body.breaks ?? {};
  const bumper = int(b.bumperSeconds, 0, 100, 0, 'breaks.bumperSeconds');
  if (bumper > 0 && bumper < 10) throw new ValidationError('breaks.bumperSeconds must be 0 or 10 to 100');
  const bumperMin = int(b.bumperMinSeconds, 0, 100, 0, 'breaks.bumperMinSeconds');
  if (bumperMin > bumper) throw new ValidationError('The shortest bumper must not be longer than the longest');
  return {
    number: int(body.number ?? null, 1, 9999, 0, 'number'),
    name,
    enabled: body.enabled !== false,
    kind: oneOf(body.kind, ['tv', 'radio'] as ChannelConfig['kind'][], 'tv', 'kind'),
    category: body.category ? String(body.category).trim().slice(0, 40) || null : null,
    radioDisplay: oneOf(body.radioDisplay, ['visualiser', 'image'] as ChannelConfig['radioDisplay'][], 'visualiser', 'radioDisplay'),
    sortMode: oneOf(body.sortMode, SORT_MODES, 'random', 'sortMode'),
    blockSize: int(body.blockSize, 2, 1000, 2, 'blockSize'),
    episodeStart: oneOf(body.episodeStart, ['first', 'random'], 'first', 'episodeStart'),
    includeSpecials: !!body.includeSpecials,
    balance: oneOf(body.balance, BALANCES, 'off', 'balance'),
    maxMoviesPerDay: body.maxMoviesPerDay == null ? null : int(body.maxMoviesPerDay, 0, 100, 0, 'maxMoviesPerDay'),
    alternate: {
      enabled: !!body.alternate?.enabled,
      shows: int(body.alternate?.shows, 1, 50, 2, 'alternate.shows'),
      films: int(body.alternate?.films, 1, 50, 2, 'alternate.films'),
    },
    content: content(body.content),
    breaks: {
      enabled: !!b.enabled,
      alignment: oneOf(b.alignment, ALIGNMENTS, 0, 'breaks.alignment'),
      adsPerBreak: int(b.adsPerBreak, 1, 10, 3, 'breaks.adsPerBreak'),
      adCategories: Array.isArray(b.adCategories) ? b.adCategories.map(String) : [],
      identPosition: oneOf(b.identPosition, IDENT_POSITIONS, 'none', 'breaks.identPosition'),
      bumperSeconds: bumper,
      bumperMinSeconds: bumperMin,
      minGap: {
        mode: oneOf(b.minGap?.mode, ['off', 'minutes', 'programmes', 'both'] as const, 'off', 'breaks.minGap.mode'),
        minutes: int(b.minGap?.minutes, 1, 600, 30, 'breaks.minGap.minutes'),
        programmes: int(b.minGap?.programmes, 1, 50, 2, 'breaks.minGap.programmes'),
      },
      filmBreaks: int(b.filmBreaks, 0, 10, 0, 'breaks.filmBreaks'),
    },
    hours: body.hours ? hours(body.hours, 'hours') : null,
    timeSlots: timeSlots(body.timeSlots),
    marathons: marathons(body.marathons),
    blocks: blocks(body.blocks),
    screen: screen(body.screen),
  };
}

export function settings(body: any): Settings {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected a JSON body');
  return {
    adsLibraryId: body.adsLibraryId ? String(body.adsLibraryId) : null,
    buildDays: oneOf(body.buildDays, [7, 14, 30] as const as (7 | 14 | 30)[], 7, 'buildDays'),
    defaultThemeId: body.defaultThemeId ? String(body.defaultThemeId) : 'modern',
    themes: list(body.themes, 'themes').map(theme),
    categories: [...new Set(list(body.categories, 'categories').map((c) => String(c).trim().slice(0, 40)).filter(Boolean))],
  };
}

function town(t: any): Town {
  const name = String(t.name ?? '').trim().slice(0, 60);
  const lat = Number(t.lat);
  const lon = Number(t.lon);
  if (!name || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) throw new ValidationError('weatherTown needs a name, lat and lon');
  return { name, lat, lon };
}

export function prefs(body: any): UserPrefs {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected a JSON body');
  const flag = (k: string, d: boolean) => (body[k] === undefined ? d : !!body[k]);
  return {
    themeId: body.themeId ? String(body.themeId) : null,
    watermark: flag('watermark', true),
    cueMarks: flag('cueMarks', true),
    pauseIcon: flag('pauseIcon', true),
    skipAds: flag('skipAds', false),
    skipBumpers: flag('skipBumpers', false),
    favourites: list(body.favourites, 'favourites').map(String).slice(0, 500),
    reduceMotion: flag('reduceMotion', false),
    weatherTown: body.weatherTown ? town(body.weatherTown) : null,
  };
}
