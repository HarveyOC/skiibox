// Types shared by the scheduler server, the admin UI and (later) the TV clients.
// Keep this file types-only so the server bundle never needs to load it at runtime.

export type SortMode =
  | 'random'
  | 'cyclic'
  | 'blockShuffle'
  | 'blockCyclic'
  | 'marathonShuffle'
  | 'marathonCyclic'
  | 'roundRobinShuffle'
  | 'roundRobinCyclic'
  | 'playlist';

export type Balance = 'off' | 'count' | 'runtime';

/** Minutes between alignment marks: 60 = :00, 30 = :00/:30, 15 = quarter hours, 0 = none. */
export type Alignment = 0 | 15 | 30 | 60;

export type IdentPosition = 'none' | 'start' | 'end' | 'both';

/** One ticked entry in the channel builder. */
export interface ContentSelection {
  itemId: string;
  /** Jellyfin item type: Series, Season, Episode, Movie, BoxSet, Playlist, MusicAlbum, Audio, MusicVideo, Folder... */
  type: string;
  name: string;
  /** For seasons and episodes, the show they belong to. */
  seriesId?: string;
  seriesName?: string;
  /** 1–100, default 50. */
  weight: number;
}

export interface BreakSettings {
  enabled: boolean;
  alignment: Alignment;
  /** Used only when alignment is 0. 1–10. */
  adsPerBreak: number;
  /** Jellyfin tags on items in the ads library. */
  adCategories: string[];
  identPosition: IdentPosition;
  /** Full-screen "coming up next" bumper length. 0 = off, otherwise 10–30. */
  bumperSeconds: number;
}

export interface ChannelConfig {
  number: number;
  name: string;
  enabled: boolean;
  sortMode: SortMode;
  /** Episodes in a row for block modes. */
  blockSize: number;
  /** Where an in-order show with no saved position starts. */
  episodeStart: 'first' | 'random';
  includeSpecials: boolean;
  balance: Balance;
  maxMoviesPerDay: number | null;
  content: ContentSelection[];
  breaks: BreakSettings;
}

export interface Ident {
  id: string;
  name: string;
  file: string;
  durationMs: number;
}

export interface Channel extends ChannelConfig {
  id: string;
  logoUrl: string | null;
  idents: Ident[];
}

export interface ChannelSummary {
  id: string;
  number: number;
  name: string;
  logoUrl: string | null;
}

export type ScheduleKind = 'programme' | 'ad' | 'ident' | 'bumper' | 'standby';

export interface ScheduleItem {
  id: number;
  channelId: string;
  kind: ScheduleKind;
  /** Epoch milliseconds, wall clock. */
  start: number;
  end: number;
  /** Set for programmes and ads: direct-play this from Jellyfin. */
  jellyfinId: string | null;
  /** Set for idents: a URL on the scheduler server. */
  mediaUrl: string | null;
  title: string;
  seriesName: string | null;
  season: number | null;
  episode: number | null;
}

export interface NowPlaying {
  channelId: string;
  serverTime: number;
  item: ScheduleItem | null;
  /** How far into the current item playback should start, in ms. */
  offsetMs: number;
  upcoming: ScheduleItem[];
}

export interface GuideChannel extends ChannelSummary {
  programmes: ScheduleItem[];
}

export interface Settings {
  adsLibraryId: string | null;
  buildDays: 7 | 14 | 30;
}

export interface AuthUser {
  id: string;
  name: string;
  isAdmin: boolean;
}

export interface LoginResponse {
  token: string;
  user: AuthUser;
}

export interface LibraryItem {
  id: string;
  name: string;
  type: string;
  hasChildren: boolean;
  seriesId?: string;
  seriesName?: string;
  season?: number;
  episode?: number;
  runtimeMs?: number;
}
