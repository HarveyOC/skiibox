import path from 'node:path';

export interface Config {
  port: number;
  dataDir: string;
  adminDir: string;
  /** Built web player, served at /watch/. */
  webDir: string;
  jellyfinUrl: string;
  jellyfinApiKey: string;
  timeZone: string;
  /** How often schedules are topped up. */
  topUpIntervalMs: number;
}

export function loadConfig(env = process.env): Config {
  const jellyfinUrl = (env.JELLYFIN_URL ?? '').replace(/\/+$/, '');
  const jellyfinApiKey = env.JELLYFIN_API_KEY ?? '';
  if (!jellyfinUrl) throw new Error('JELLYFIN_URL is required');
  if (!jellyfinApiKey) throw new Error('JELLYFIN_API_KEY is required (Jellyfin Dashboard > API Keys)');
  return {
    port: Number(env.PORT ?? 8080),
    dataDir: path.resolve(env.DATA_DIR ?? './data'),
    adminDir: path.resolve(env.ADMIN_DIR ?? path.join(import.meta.dirname, '../../admin/dist')),
    webDir: path.resolve(env.WEB_DIR ?? path.join(import.meta.dirname, '../../clients/web/dist')),
    jellyfinUrl,
    jellyfinApiKey,
    timeZone: env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone,
    topUpIntervalMs: 6 * 60 * 60 * 1000,
  };
}
