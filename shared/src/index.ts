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

/** Minutes between alignment marks: 60 = :00, 30 = :00/:30, 15 = quarter hours, 5 = every 5 minutes, 0 = none. */
export type Alignment = 0 | 5 | 15 | 30 | 60;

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
  /** Keep this item inside a daily window. Programmes must finish by the end. */
  hours?: HoursWindow;
  /** Seasonal: only airs between these dates (MM-DD), easing in and out. */
  seasonal?: { from: string; to: string };
  /** Jellyfin collections this was added with. Unticking one removes everything it added. */
  collectionIds?: string[];
}

/** Minutes after local midnight. If end <= start the window runs overnight. */
export interface HoursWindow {
  start: number;
  end: number;
}

/** 0 = Sunday … 6 = Saturday. */
export type Weekday = number;

export interface TimeSlot {
  id: string;
  days: Weekday[];
  /** Minutes after midnight, on the hour or half hour. */
  time: number;
  /** Shows or movies. Shows play in order, anything else at random. */
  content: ContentSelection[];
  /** 'natural' = one programme; a number = keep going until that time (minutes after midnight). */
  end: 'natural' | number;
  /** Gentle waits for the current programme to end; hard cuts it off. */
  start: 'gentle' | 'hard';
}

export interface Repeat {
  every: 'day' | 'week' | 'fortnight' | 'month';
  /** Week, fortnight and month-by-weekday. */
  weekday?: Weekday;
  /** Fortnight: a date (YYYY-MM-DD) the marathon runs on. */
  anchor?: string;
  /** Month: "the 14th" (date) or "first Saturday" (weekday). */
  monthMode?: 'date' | 'weekday';
  /** Month by date: 1–31. */
  day?: number;
  /** Month by weekday: 1–4, or 5 for the last one. */
  nth?: number;
}

export interface Marathon {
  id: string;
  /** One show, or some of its seasons or episodes. */
  content: ContentSelection[];
  /** Minutes after midnight. */
  time: number;
  repeat: Repeat;
  length: { kind: 'episodes' | 'minutes'; value: number };
  startFrom: 'last' | 'episode' | 'random';
  startEpisodeId?: string;
}

/** A block on the weekly grid: off air, or a different content pool. */
export interface ScheduleBlock {
  id: string;
  kind: 'offline' | 'swap';
  day: Weekday;
  /** Minutes after midnight. */
  start: number;
  /** Minutes, up to 24 hours. May run past midnight. */
  duration: number;
  /** Swap blocks only. */
  content: ContentSelection[];
}

export interface BreakSettings {
  enabled: boolean;
  alignment: Alignment;
  /** Used only when alignment is 0. 1–10. */
  adsPerBreak: number;
  /** Jellyfin tags on items in the ads library. */
  adCategories: string[];
  identPosition: IdentPosition;
  /** Longest "coming up next" bumper: 0 = off, otherwise 10–100 seconds. Without alignment the bumper is this long. */
  bumperSeconds: number;
  /** Shortest bumper with alignment (0 up to bumperSeconds). Room for it is kept before ads are added. */
  bumperMinSeconds?: number;
  /** Ads only once enough programme time and/or programmes have aired since the last ad break. Until then programmes run straight on. */
  minGap: MinAdGap;
  /** Ad breaks inside each film, evenly spaced at its chapters (0–10). Missing on older channels = 0. */
  filmBreaks?: number;
}

export interface MinAdGap {
  mode: 'off' | 'minutes' | 'programmes' | 'both';
  /** Programme minutes since the last ad break. */
  minutes: number;
  /** Programmes since the last ad break. */
  programmes: number;
}

export interface ChannelConfig {
  number: number;
  name: string;
  enabled: boolean;
  kind: 'tv' | 'radio';
  /** One of the categories in Settings, or null. */
  category: string | null;
  /** Radio: what the screen shows. */
  radioDisplay: 'visualiser' | 'image';
  sortMode: SortMode;
  /** Episodes in a row for block modes. */
  blockSize: number;
  /** Where an in-order show with no saved position starts. */
  episodeStart: 'first' | 'random';
  includeSpecials: boolean;
  balance: Balance;
  maxMoviesPerDay: number | null;
  /** Take turns: this many shows (in the sort mode) then this many films (random). Missing on older channels = off. */
  alternate?: { enabled: boolean; shows: number; films: number };
  content: ContentSelection[];
  breaks: BreakSettings;
  /** Keep the whole channel inside a daily window; off air outside it. */
  hours: HoursWindow | null;
  timeSlots: TimeSlot[];
  marathons: Marathon[];
  blocks: ScheduleBlock[];
  screen: ScreenSettings;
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
  /** Uploaded files by slot, as URLs. */
  assets: ChannelAssets;
  idents: Ident[];
}

/** Per-channel uploads besides the logo and idents. */
export type AssetSlot = 'radioImage' | 'offlineImage' | 'offlineMusic' | 'bumperMusic' | 'cueImage' | 'overlayLogo';
export type ChannelAssets = Partial<Record<AssetSlot, string>>;

/** On-screen extras drawn by the client. */
export interface ScreenSettings {
  watermark: {
    corner: 'tl' | 'tr' | 'bl' | 'br';
    /** Height as % of the screen, 3–20. */
    size: number;
    /** 10–100. */
    opacity: number;
    showDuringIdents: boolean;
  };
  /** Lower-third "Next: …" strip near the end of a programme. */
  overlayBumper: { enabled: boolean; secondsBeforeEnd: number; showFor: number };
  /** Corner mark before a break. 'ticker' is the rotating preset; 'image' uses the uploaded cue image. */
  cue: { enabled: boolean; secondsBeforeEnd: number; style: 'ticker' | 'image' };
  /** Off-air screen. "{time}" in the message becomes the time the channel returns. */
  offline: { message: string; background: 'random' | string; textColour: string };
}

export interface Theme {
  id: string;
  name: string;
  /** Layout: clean modern, or a classic early-2000s satellite guide. */
  base: 'modern' | 'classic';
  builtIn?: boolean;
  colours: {
    background: string;
    panel: string;
    panelAlt: string;
    accent: string;
    text: string;
    muted: string;
    focus: string;
    focusText: string;
    /** Classic layout: the light bars above and below the info banner and guide. */
    bar: string;
    barText: string;
  };
  /** CSS font-family. */
  font: string;
  /** Panel corner radius, rem (0–2). */
  radius: number;
  backgroundImage: string | null;
}

export interface ThemeList {
  defaultThemeId: string;
  themes: Theme[];
}

export interface ChannelSummary {
  id: string;
  number: number;
  name: string;
  logoUrl: string | null;
  kind: 'tv' | 'radio';
  radioDisplay: 'visualiser' | 'image';
  category: string | null;
  assets: ChannelAssets;
  screen: ScreenSettings;
}

export type ScheduleKind = 'programme' | 'ad' | 'ident' | 'bumper' | 'standby' | 'offline';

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
  /** Set when a film is split by ad breaks: this item is one part of it. */
  part?: FilmPart;
  /** Ads and idents: volume (0–1) that brings a loud one down to programme level. Null when not measured. */
  gain?: number | null;
}

export interface FilmPart {
  /** Where in the file this part starts. Above 0 means it carries on after a break. */
  offsetMs: number;
  /** Length of the whole film, without breaks. */
  runtimeMs: number;
  /** When the whole film starts and ends, breaks included. */
  start: number;
  end: number;
}

/** Description for the TV info panel. from: 'item' = the episode or film itself, 'show' = its series. */
export interface ProgrammeInfo {
  overview: string | null;
  from: 'item' | 'show' | null;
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
  defaultThemeId: string;
  /** Themes made in the designer (the presets aren't stored). */
  themes: Theme[];
  /** Channel categories for the guide, in order. */
  categories: string[];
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

/** A viewer's own settings, saved against their Jellyfin user. */
export interface UserPrefs {
  /** The viewer's theme, or null to use the default set in the admin. */
  themeId: string | null;
  watermark: boolean;
  cueMarks: boolean;
  pauseIcon: boolean;
  /** Jump over ads (and the filler between them), running ahead of the schedule until changing channel. */
  skipAds: boolean;
  /** Jump over "coming up next" bumpers. */
  skipBumpers: boolean;
  /** Favourite channel ids. */
  favourites: string[];
  /** No animated backgrounds, fades or slides on the TV. */
  reduceMotion: boolean;
  /** Where the SKIIFAX forecast is for, or null for London. */
  weatherTown: Town | null;
}

export interface Town {
  name: string;
  lat: number;
  lon: number;
}

/** A town found by name, with enough to tell two of the same name apart. */
export interface TownMatch extends Town {
  region: string;
}

// ---- SKIIFAX ----

/** Teletext colours: black, red, green, yellow, blue, magenta, cyan, white. */
export type SkiifaxColour = 'k' | 'r' | 'g' | 'y' | 'b' | 'm' | 'c' | 'w';

/** Text placed on the 40-column grid. Characters U+E000–U+E03F are 2×3 block graphics (bit 0 is top left). */
export interface SkiifaxText {
  /** 1–23; the client draws row 0 (header) and row 24 (colour keys). */
  row: number;
  col: number;
  text: string;
  fg?: SkiifaxColour;
  bg?: SkiifaxColour;
  /** Double height, covering this row and the next. */
  tall?: boolean;
}

export interface SkiifaxSubpage {
  text: SkiifaxText[];
  /** Pages the viewer can pick with Up, Down and OK. */
  links: { row: number; rows: number; page: number }[];
}

export interface SkiifaxPage {
  number: number;
  subpages: SkiifaxSubpage[];
}
