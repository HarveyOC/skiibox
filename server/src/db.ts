import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AssetSlot, Channel, ChannelSummary, UserPrefs, ChannelConfig, Ident, ScheduleItem, ScheduleKind, Settings, FilmPart } from '@skiibox/shared';
import type { BuildState } from './engine/types.js';
import { DEFAULT_SCREEN } from './themes.js';
import { gainFor } from './loudness.js';

export interface StoredChannel extends ChannelConfig {
  id: string;
  logo: string | null;
  idents: Ident[];
  /** Stored file names by slot. */
  assets: Partial<Record<AssetSlot, string>>;
}

export interface NewScheduleRow {
  kind: ScheduleKind;
  start: number;
  end: number;
  jellyfinId: string | null;
  mediaFile: string | null;
  title: string;
  seriesName: string | null;
  season: number | null;
  episode: number | null;
  groupKey: string | null;
  /** Engine state after this programme; set on programme rows only. */
  state: BuildState | null;
  /** Films split by ad breaks. */
  part?: FilmPart;
}

interface ScheduleRow {
  id: number;
  channel_id: string;
  kind: ScheduleKind;
  start: number;
  end: number;
  jellyfin_id: string | null;
  media_file: string | null;
  title: string;
  series_name: string | null;
  season: number | null;
  episode: number | null;
  state: string | null;
  part: string | null;
}

const CHANNEL_DEFAULTS: Partial<ChannelConfig> = {
  kind: 'tv',
  category: null,
  radioDisplay: 'visualiser',
  hours: null,
  timeSlots: [],
  marathons: [],
  blocks: [],
  screen: DEFAULT_SCREEN,
};

export const DEFAULT_PREFS: UserPrefs = {
  themeId: null,
  watermark: true,
  cueMarks: true,
  pauseIcon: true,
  skipAds: false,
  skipBumpers: false,
  favourites: [],
  reduceMotion: false,
  weatherTown: null,
};

const DEFAULT_SETTINGS: Settings = { adsLibraryId: null, buildDays: 7, defaultThemeId: 'modern', themes: [], categories: [] };

export class Store {
  db: Database.Database;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.db = new Database(path.join(dataDir, 'skiibox.db'));
    // One process owns the database. Exclusive locking keeps SQLite off shared memory (mmap), which
    // crashes with SIGBUS on Windows/Docker Desktop bind mounts. A rollback journal avoids -shm files too.
    this.db.pragma('locking_mode = EXCLUSIVE');
    this.db.pragma('journal_mode = DELETE');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS channels (
        id TEXT PRIMARY KEY,
        number INTEGER NOT NULL UNIQUE,
        config TEXT NOT NULL,
        logo TEXT,
        idents TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS schedule (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        start INTEGER NOT NULL,
        end INTEGER NOT NULL,
        jellyfin_id TEXT,
        media_file TEXT,
        title TEXT NOT NULL,
        series_name TEXT,
        season INTEGER,
        episode INTEGER,
        group_key TEXT,
        state TEXT,
        part TEXT
      );
      CREATE INDEX IF NOT EXISTS schedule_channel_start ON schedule(channel_id, start);
      CREATE TABLE IF NOT EXISTS user_prefs (user_id TEXT PRIMARY KEY, prefs TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS loudness (key TEXT PRIMARY KEY, lufs REAL);
    `);
    const cols = (this.db.prepare('PRAGMA table_info(channels)').all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes('assets')) this.db.exec("ALTER TABLE channels ADD COLUMN assets TEXT NOT NULL DEFAULT '{}'");
    const scheduleCols = (this.db.prepare('PRAGMA table_info(schedule)').all() as { name: string }[]).map((c) => c.name);
    if (!scheduleCols.includes('part')) this.db.exec('ALTER TABLE schedule ADD COLUMN part TEXT');
    this.db.pragma('foreign_keys = ON');
    this.convertFollowedCollections();
  }

  /** Channels used to be able to follow one collection. Tick it instead; the next schedule build adds its items. */
  private convertFollowedCollections() {
    for (const r of this.db.prepare('SELECT id, config FROM channels').all() as { id: string; config: string }[]) {
      const { autoCollectionId, ...config } = JSON.parse(r.config) as ChannelConfig & { autoCollectionId?: string | null };
      if (autoCollectionId === undefined) continue;
      if (autoCollectionId) config.content = [{ itemId: autoCollectionId, type: 'BoxSet', name: config.name, weight: 50 }];
      this.updateChannel(r.id, config);
    }
  }

  // ---- Settings ----

  getSettings(): Settings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const r of rows) s[r.key] = JSON.parse(r.value);
    return s as unknown as Settings;
  }

  saveSettings(s: Settings) {
    const stmt = this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    this.db.transaction(() => {
      for (const [k, v] of Object.entries(s)) stmt.run(k, JSON.stringify(v));
    })();
  }

  // ---- Viewers ----

  getPrefs(userId: string): UserPrefs {
    const r = this.db.prepare('SELECT prefs FROM user_prefs WHERE user_id = ?').get(userId) as { prefs: string } | undefined;
    return { ...DEFAULT_PREFS, ...(r ? JSON.parse(r.prefs) : {}) };
  }

  savePrefs(userId: string, prefs: UserPrefs) {
    this.db
      .prepare('INSERT INTO user_prefs (user_id, prefs) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET prefs = excluded.prefs')
      .run(userId, JSON.stringify(prefs));
  }

  // ---- Channels ----

  private rowToChannel(r: { id: string; config: string; logo: string | null; idents: string; assets: string }): StoredChannel {
    // Fields added after a channel was saved get their defaults.
    const config = { ...CHANNEL_DEFAULTS, ...(JSON.parse(r.config) as ChannelConfig) };
    return { ...config, id: r.id, logo: r.logo, idents: JSON.parse(r.idents), assets: JSON.parse(r.assets ?? '{}') };
  }

  listChannels(): StoredChannel[] {
    return (this.db.prepare('SELECT * FROM channels ORDER BY number').all() as any[]).map((r) => this.rowToChannel(r));
  }

  getChannel(id: string): StoredChannel | null {
    const r = this.db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as any;
    return r ? this.rowToChannel(r) : null;
  }

  numberTaken(number: number, exceptId?: string): boolean {
    const r = this.db.prepare('SELECT id FROM channels WHERE number = ?').get(number) as { id: string } | undefined;
    return !!r && r.id !== exceptId;
  }

  createChannel(config: ChannelConfig): StoredChannel {
    const id = randomUUID();
    this.db.prepare('INSERT INTO channels (id, number, config) VALUES (?, ?, ?)').run(id, config.number, JSON.stringify(config));
    return this.getChannel(id)!;
  }

  updateChannel(id: string, config: ChannelConfig) {
    this.db.prepare('UPDATE channels SET number = ?, config = ? WHERE id = ?').run(config.number, JSON.stringify(config), id);
  }

  /** Replaces what a channel plays, leaving its other settings alone. */
  updateContent(id: string, { content, timeSlots, marathons, blocks }: Pick<ChannelConfig, 'content' | 'timeSlots' | 'marathons' | 'blocks'>) {
    const r = this.db.prepare('SELECT config FROM channels WHERE id = ?').get(id) as { config: string } | undefined;
    if (r) this.updateChannel(id, { ...(JSON.parse(r.config) as ChannelConfig), content, timeSlots, marathons, blocks });
  }

  setLogo(id: string, logo: string | null) {
    this.db.prepare('UPDATE channels SET logo = ? WHERE id = ?').run(logo, id);
  }

  setIdents(id: string, idents: Ident[]) {
    this.db.prepare('UPDATE channels SET idents = ? WHERE id = ?').run(JSON.stringify(idents), id);
  }

  setAsset(id: string, slot: AssetSlot, file: string | null) {
    const c = this.getChannel(id);
    if (!c) return;
    const assets = { ...c.assets };
    if (file) assets[slot] = file;
    else delete assets[slot];
    this.db.prepare('UPDATE channels SET assets = ? WHERE id = ?').run(JSON.stringify(assets), id);
  }

  deleteChannel(id: string) {
    this.db.prepare('DELETE FROM channels WHERE id = ?').run(id);
  }

  // ---- Schedule ----

  /** End of the last scheduled item, and the engine state from the last programme. */
  scheduleTail(channelId: string): { end: number; state: unknown } | null {
    const last = this.db
      .prepare('SELECT end FROM schedule WHERE channel_id = ? ORDER BY start DESC LIMIT 1')
      .get(channelId) as { end: number } | undefined;
    if (!last) return null;
    const prog = this.db
      .prepare("SELECT state FROM schedule WHERE channel_id = ? AND kind = 'programme' ORDER BY start DESC LIMIT 1")
      .get(channelId) as { state: string | null } | undefined;
    return { end: last.end, state: prog?.state ? JSON.parse(prog.state) : null };
  }

  /** Last aired time of each programme item in a window, for repeat avoidance. */
  recentProgrammes(channelId: string, from: number, to: number): Map<string, number> {
    const rows = this.db
      .prepare(
        "SELECT jellyfin_id, MAX(start) AS t FROM schedule WHERE channel_id = ? AND kind = 'programme' AND start >= ? AND start < ? GROUP BY jellyfin_id",
      )
      .all(channelId, from, to) as { jellyfin_id: string; t: number }[];
    return new Map(rows.map((r) => [r.jellyfin_id, r.t]));
  }

  appendSchedule(channelId: string, rows: NewScheduleRow[]) {
    const stmt = this.db.prepare(
      `INSERT INTO schedule (channel_id, kind, start, end, jellyfin_id, media_file, title, series_name, season, episode, group_key, state, part)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.db.transaction(() => {
      for (const r of rows)
        stmt.run(
          channelId,
          r.kind,
          r.start,
          r.end,
          r.jellyfinId,
          r.mediaFile,
          r.title,
          r.seriesName,
          r.season,
          r.episode,
          r.groupKey,
          r.state ? JSON.stringify(r.state) : null,
          r.part ? JSON.stringify(r.part) : null,
        );
    })();
  }

  /**
   * Drop everything from the first programme that starts at or after `now`.
   * What is airing now (and the break leading into the next programme) is kept, including the rest of a split film.
   */
  truncateFuture(channelId: string, now: number) {
    const next = this.db
      .prepare("SELECT start FROM schedule WHERE channel_id = ? AND kind = 'programme' AND start >= ? AND COALESCE(json_extract(part, '$.offsetMs'), 0) = 0 ORDER BY start LIMIT 1")
      .get(channelId, now) as { start: number } | undefined;
    if (next) this.db.prepare('DELETE FROM schedule WHERE channel_id = ? AND start >= ?').run(channelId, next.start);
  }

  clearSchedule(channelId: string) {
    this.db.prepare('DELETE FROM schedule WHERE channel_id = ?').run(channelId);
  }

  pruneBefore(t: number) {
    this.db.prepare('DELETE FROM schedule WHERE end < ?').run(t);
  }

  // ---- Loudness of ads and idents ----

  loudnessKeys(): Set<string> {
    return new Set((this.db.prepare('SELECT key FROM loudness').all() as { key: string }[]).map((r) => r.key));
  }

  setLoudness(key: string, lufs: number | null) {
    this.db.prepare('INSERT INTO loudness (key, lufs) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET lufs = excluded.lufs').run(key, lufs);
  }

  itemAt(channelId: string, t: number): ScheduleItem | null {
    const r = this.db
      .prepare(`SELECT schedule.*, loudness.lufs FROM schedule LEFT JOIN loudness ON loudness.key = COALESCE(schedule.jellyfin_id, 'file:' || schedule.media_file) WHERE channel_id = ? AND start <= ? AND end > ? ORDER BY start DESC LIMIT 1`)
      .get(channelId, t, t) as ScheduleRow | undefined;
    return r ? toItem(r) : null;
  }

  itemsBetween(channelId: string, from: number, to: number, kinds?: ScheduleKind[], limit = 5000): ScheduleItem[] {
    const kindSql = kinds?.length ? ` AND kind IN (${kinds.map(() => '?').join(',')})` : '';
    const rows = this.db
      .prepare(`SELECT schedule.*, loudness.lufs FROM schedule LEFT JOIN loudness ON loudness.key = COALESCE(schedule.jellyfin_id, 'file:' || schedule.media_file) WHERE channel_id = ? AND end > ? AND start < ?${kindSql} ORDER BY start LIMIT ?`)
      .all(channelId, from, to, ...(kinds ?? []), limit) as ScheduleRow[];
    return rows.map(toItem);
  }

  itemsFrom(channelId: string, from: number, limit: number): ScheduleItem[] {
    const rows = this.db
      .prepare(`SELECT schedule.*, loudness.lufs FROM schedule LEFT JOIN loudness ON loudness.key = COALESCE(schedule.jellyfin_id, 'file:' || schedule.media_file) WHERE channel_id = ? AND start >= ? ORDER BY start LIMIT ?`)
      .all(channelId, from, limit) as ScheduleRow[];
    return rows.map(toItem);
  }
}

function toItem(r: ScheduleRow & { lufs?: number | null }): ScheduleItem {
  return {
    id: r.id,
    channelId: r.channel_id,
    kind: r.kind,
    start: r.start,
    end: r.end,
    jellyfinId: r.jellyfin_id,
    mediaUrl: r.media_file ? `/media/idents/${r.media_file}` : null,
    title: r.title,
    seriesName: r.series_name,
    season: r.season,
    episode: r.episode,
    ...(r.part ? { part: JSON.parse(r.part) } : {}),
    ...(r.kind === 'ad' || r.kind === 'ident' ? { gain: gainFor(r.lufs) } : {}),
  };
}

export function toPublicChannel(c: StoredChannel): Channel {
  const { logo, assets, ...rest } = c;
  const urls: Channel['assets'] = {};
  for (const [k, v] of Object.entries(assets)) urls[k as AssetSlot] = `/media/assets/${v}`;
  return { ...rest, logoUrl: logo ? `/media/logos/${logo}` : null, assets: urls };
}

export function toSummary(c: StoredChannel): ChannelSummary {
  const p = toPublicChannel(c);
  return { id: p.id, number: p.number, name: p.name, logoUrl: p.logoUrl, kind: p.kind, radioDisplay: p.radioDisplay, category: p.category, assets: p.assets, screen: p.screen };
}
