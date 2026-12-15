import type { Alignment, Balance, ChannelConfig, ContentSelection, IdentPosition, Settings, SortMode } from '@skiibox/shared';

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
const ALIGNMENTS: Alignment[] = [0, 15, 30, 60];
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

function content(v: unknown): ContentSelection[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ValidationError('content must be a list');
  return v.map((s: any, i) => {
    if (!s || typeof s.itemId !== 'string' || typeof s.type !== 'string')
      throw new ValidationError(`content[${i}] needs itemId and type`);
    return {
      itemId: s.itemId,
      type: s.type,
      name: String(s.name ?? ''),
      ...(s.seriesId ? { seriesId: String(s.seriesId) } : {}),
      ...(s.seriesName ? { seriesName: String(s.seriesName) } : {}),
      weight: int(s.weight, 1, 100, 50, `content[${i}].weight`),
    };
  });
}

export function channelConfig(body: any): ChannelConfig {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected a JSON body');
  const name = String(body.name ?? '').trim();
  if (!name) throw new ValidationError('name is required');
  const b = body.breaks ?? {};
  const bumper = int(b.bumperSeconds, 0, 30, 0, 'breaks.bumperSeconds');
  if (bumper > 0 && bumper < 10) throw new ValidationError('breaks.bumperSeconds must be 0 or 10 to 30');
  return {
    number: int(body.number ?? null, 1, 9999, 0, 'number'),
    name,
    enabled: body.enabled !== false,
    sortMode: oneOf(body.sortMode, SORT_MODES, 'random', 'sortMode'),
    blockSize: int(body.blockSize, 2, 1000, 2, 'blockSize'),
    episodeStart: oneOf(body.episodeStart, ['first', 'random'], 'first', 'episodeStart'),
    includeSpecials: !!body.includeSpecials,
    balance: oneOf(body.balance, BALANCES, 'off', 'balance'),
    maxMoviesPerDay: body.maxMoviesPerDay == null ? null : int(body.maxMoviesPerDay, 0, 100, 0, 'maxMoviesPerDay'),
    content: content(body.content),
    breaks: {
      enabled: !!b.enabled,
      alignment: oneOf(b.alignment, ALIGNMENTS, 0, 'breaks.alignment'),
      adsPerBreak: int(b.adsPerBreak, 1, 10, 3, 'breaks.adsPerBreak'),
      adCategories: Array.isArray(b.adCategories) ? b.adCategories.map(String) : [],
      identPosition: oneOf(b.identPosition, IDENT_POSITIONS, 'none', 'breaks.identPosition'),
      bumperSeconds: bumper,
    },
  };
}

export function settings(body: any): Settings {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected a JSON body');
  return {
    adsLibraryId: body.adsLibraryId ? String(body.adsLibraryId) : null,
    buildDays: oneOf(body.buildDays, [7, 14, 30] as const as (7 | 14 | 30)[], 7, 'buildDays'),
  };
}
