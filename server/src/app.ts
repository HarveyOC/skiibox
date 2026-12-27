import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import type { AssetSlot, SkiifaxPage, TownMatch, ChannelSummary, ThemeList, GuideChannel, LoginResponse, NowPlaying, ScheduleKind, ProgrammeInfo } from '@skiibox/shared';
import { Auth } from './auth.js';
import { Skiifax } from './skiifax/index.js';
import { DEFAULT_PLACE, type GetText } from './skiifax/sources.js';
import type { Config } from './config.js';
import { Store, toPublicChannel, toSummary } from './db.js';
import { Jellyfin, JellyfinError } from './jellyfin.js';
import { collectionContent, loadAds } from './library.js';
import { AUDIO_EXT, IMAGE_EXT, MediaStore, probeDurationMs, VIDEO_EXT } from './media.js';
import { LoudnessQueue, type Measure } from './loudness.js';
import { Scheduler } from './scheduler.js';
import { REMOTE_KEYS, type RemoteKey, RemoteHub } from './remote.js';
import { PRESET_THEMES, withDefaults } from './themes.js';
import * as validate from './validate.js';

const HOUR = 60 * 60 * 1000;
const ASSET_SLOTS: Record<AssetSlot, string[]> = {
  radioImage: IMAGE_EXT,
  offlineImage: IMAGE_EXT,
  offlineMusic: AUDIO_EXT,
  bumperMusic: AUDIO_EXT,
  cueImage: IMAGE_EXT,
  overlayLogo: IMAGE_EXT,
};
const MAX_UPLOAD = 500 * 1024 * 1024;

export interface App {
  server: FastifyInstance;
  store: Store;
  scheduler: Scheduler;
  loudness: LoudnessQueue;
}

export async function buildApp(config: Config, opts: FastifyServerOptions & { now?: () => number; measure?: Measure; skiifaxFetch?: GetText } = {}): Promise<App> {
  const { now = Date.now, measure, skiifaxFetch, ...fastifyOpts } = opts;
  const server = Fastify({ logger: true, ...fastifyOpts });
  const store = new Store(config.dataDir);
  const media = new MediaStore(config.dataDir);
  const jf = new Jellyfin(config.jellyfinUrl, config.jellyfinApiKey);
  const auth = new Auth(jf);
  const scheduler = new Scheduler(store, jf, server.log, config.timeZone, now);
  const skiifax = new Skiifax(config.timeZone, (m) => server.log.warn(m), skiifaxFetch, now);
  // Ads and idents get measured once, so loud ones can be turned down on the TV.
  const loudness = new LoudnessQueue(store, measure, (m) => server.log.warn(m));
  scheduler.onMedia = (ads, idents) =>
    loudness.add([
      ...ads.map((a) => ({ key: a.id, input: `${config.jellyfinUrl}/Videos/${a.id}/stream?static=true&api_key=${config.jellyfinApiKey}` })),
      ...idents.map((i) => ({ key: `file:${i.file}`, input: path.join(media.idents, i.file) })),
    ]);

  await server.register(multipart, { limits: { fileSize: MAX_UPLOAD, files: 1 } });

  server.setErrorHandler((err, req, reply) => {
    if (err instanceof validate.ValidationError) return reply.code(400).send({ error: err.message });
    if (err instanceof JellyfinError) {
      req.log.warn({ err }, 'jellyfin request failed');
      return reply.code(err.status === 401 ? 401 : 502).send({ error: err.message });
    }
    req.log.error({ err });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    return reply.code(status).send({ error: status < 500 ? (err as Error).message : 'Server error' });
  });

  // ---- Public ----

  server.get('/api/health', async () => ({ ok: true }));

  /** Where clients stream from. */
  server.get('/api/client-config', async () => ({ jellyfinUrl: config.jellyfinUrl }));

  // Artwork for the TV guide and banner. Episodes use their show's images. No sign-in, so <img> can load it;
  // Jellyfin serves images without a token anyway.
  const artTarget = new Map<string, string>();
  const ART = { backdrop: ['Backdrop', 1280], logo: ['Logo', 800], poster: ['Primary', 400] } as const;
  server.get('/api/art/:id/:type', async (req, reply) => {
    const { id, type } = req.params as { id: string; type: string };
    const art = ART[type as keyof typeof ART];
    if (!art || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return reply.code(404).send();
    let target = artTarget.get(id);
    if (target === undefined) {
      const [item] = await jf.byIds([id]).catch(() => []);
      if (!item) return reply.code(404).send();
      target = item.SeriesId ?? item.Id;
      if (artTarget.size > 5000) artTarget.clear();
      artTarget.set(id, target);
    }
    reply.header('cache-control', 'public, max-age=86400');
    return reply.redirect(`${config.jellyfinUrl}/Items/${encodeURIComponent(target)}/Images/${art[0]}?maxWidth=${art[1]}&quality=85`, 302);
  });

  server.post('/api/auth/login', async (req, reply): Promise<LoginResponse | void> => {
    const { username, password, deviceId } = (req.body ?? {}) as { username?: string; password?: string; deviceId?: unknown };
    if (!username) return reply.code(400).send({ error: 'username is required' });
    try {
      return await jf.login(username, password ?? '', typeof deviceId === 'string' ? deviceId : undefined);
    } catch (err) {
      if (err instanceof JellyfinError && err.status === 401)
        return reply.code(401).send({ error: 'Wrong username or password' });
      throw err;
    }
  });

  // ---- Phone remote (the pairing code is the phone's credential) ----

  const remotes = new RemoteHub(now);
  const failedJoins = new Map<string, number[]>();

  server.get('/api/remote/events', async (req, reply) => {
    const q = req.query as { tv?: string; secret?: string };
    reply.hijack();
    if (!remotes.attach(q.tv ?? '', q.secret ?? '', reply.raw)) {
      reply.raw.writeHead(404, { 'Content-Type': 'application/json' });
      reply.raw.end(JSON.stringify({ error: 'Unknown TV' }));
    }
  });

  server.post('/api/remote/join', async (req, reply) => {
    // Slow down guessing: 10 wrong codes a minute per address.
    const recent = (failedJoins.get(req.ip) ?? []).filter((t) => now() - t < 60_000);
    if (recent.length >= 10) return reply.code(429).send({ error: 'Too many tries. Wait a minute.' });
    const code = String((req.body as { code?: unknown })?.code ?? '').replace(/\D/g, '');
    const remote = remotes.join(code);
    if (!remote) {
      failedJoins.set(req.ip, [...recent, now()]);
      return reply.code(404).send({ error: "That code didn't match a TV" });
    }
    return { remote };
  });

  server.post('/api/remote/send', async (req, reply) => {
    const b = (req.body ?? {}) as { remote?: string; key?: string; digit?: number };
    if (!REMOTE_KEYS.includes(b.key as RemoteKey)) throw new validate.ValidationError('Unknown key');
    const digit = b.key === 'digit' ? Number(b.digit) : undefined;
    if (b.key === 'digit' && !(Number.isInteger(digit) && digit! >= 0 && digit! <= 9)) throw new validate.ValidationError('digit must be 0–9');
    if (!remotes.send(String(b.remote ?? ''), b.key as RemoteKey, digit)) return reply.code(404).send({ error: 'Not paired. Scan the code on the TV again.' });
    return reply.code(204).send();
  });

  // Logos and idents are fetched by <img>/<video> tags, which can't send auth headers.
  await server.register(fastifyStatic, { root: media.logos, prefix: '/media/logos/', decorateReply: false });
  await server.register(fastifyStatic, { root: media.idents, prefix: '/media/idents/', decorateReply: false });
  await server.register(fastifyStatic, { root: media.assets, prefix: '/media/assets/', decorateReply: false });

  // ---- Any signed-in user (clients) ----

  await server.register(async (api) => {
    api.addHook('preHandler', auth.requireUser);

    api.get('/api/auth/me', async (req) => req.user);

    /** A TV asks for a pairing code (and keeps its id across code refreshes). */
    api.post('/api/remote/register', async (req) => {
      const b = (req.body ?? {}) as { tvId?: string; secret?: string };
      return remotes.register(b.tvId && b.secret ? { tvId: b.tvId, secret: b.secret } : undefined);
    });

    // Info panel: the episode's description, or the show's when the episode has none.
    const infoCache = new Map<string, ProgrammeInfo>();
    api.get('/api/info/:id', async (req, reply): Promise<ProgrammeInfo | void> => {
      const { id } = req.params as { id: string };
      if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return reply.code(404).send();
      const hit = infoCache.get(id);
      if (hit) return hit;
      const item = await jf.withOverview(id);
      if (!item) return reply.code(404).send({ error: 'Not found' });
      let overview = item.Overview?.trim() || null;
      let from: ProgrammeInfo['from'] = overview ? 'item' : null;
      if (!overview && item.SeriesId) {
        overview = (await jf.withOverview(item.SeriesId).catch(() => undefined))?.Overview?.trim() || null;
        if (overview) from = 'show';
      }
      const info: ProgrammeInfo = { overview, from };
      if (infoCache.size > 2000) infoCache.clear();
      infoCache.set(id, info);
      return info;
    });

    api.get('/api/me/prefs', async (req) => store.getPrefs(req.user.id));
    api.put('/api/me/prefs', async (req) => {
      const p = validate.prefs(req.body);
      store.savePrefs(req.user.id, p);
      return p;
    });

    /** Every SKIIFAX page, laid out and ready to draw. */
    api.get('/api/skiifax', async (req): Promise<SkiifaxPage[]> => skiifax.pages(store.getPrefs(req.user.id).weatherTown ?? DEFAULT_PLACE));

    /** Towns by name, for choosing the forecast's. */
    api.get('/api/towns', async (req, reply): Promise<TownMatch[] | void> => {
      const q = String((req.query as { q?: string }).q ?? '').trim().slice(0, 60);
      if (q.length < 2) return [];
      try {
        return await skiifax.towns(q);
      } catch (err) {
        req.log.warn({ err }, 'town search failed');
        return reply.code(502).send({ error: "Couldn't search for towns. Try again shortly." });
      }
    });

    /** Guide categories, in order. */
    api.get('/api/categories', async () => store.getSettings().categories);

    api.get('/api/themes', async (): Promise<ThemeList> => {
      const s = store.getSettings();
      return { defaultThemeId: s.defaultThemeId, themes: [...PRESET_THEMES, ...s.themes.map(withDefaults)] };
    });

    api.get('/api/channels', async (): Promise<ChannelSummary[]> =>
      store
        .listChannels()
        .filter((c) => c.enabled)
        .map(toSummary),
    );

    api.get('/api/channels/:id/now', async (req, reply): Promise<NowPlaying | void> => {
      const { id } = req.params as { id: string };
      if (!store.getChannel(id)) return reply.code(404).send({ error: 'No such channel' });
      // A viewer who paused or skipped ahead asks for their own point in the schedule.
      const q = req.query as { at?: string };
      const t = q.at && Number.isFinite(Number(q.at)) ? Number(q.at) : now();
      const item = store.itemAt(id, t);
      // At least 10 items, and always far enough to include the next few programmes, however long the breaks.
      const ahead = store.itemsFrom(id, item ? item.end : t, 300);
      let progs = 0;
      let last = -1;
      for (let i = 0; i < ahead.length && progs < 3; i++) if (ahead[i].kind === 'programme' && !ahead[i].part?.offsetMs) (progs++, (last = i));
      const cut = Math.max(10, last + 1);
      const upcoming = ahead.slice(0, cut);
      return { channelId: id, serverTime: now(), item, offsetMs: item ? t - item.start : 0, upcoming };
    });

    api.get('/api/channels/:id/schedule', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!store.getChannel(id)) return reply.code(404).send({ error: 'No such channel' });
      const q = req.query as { from?: string; to?: string; kinds?: string };
      const from = q.from ? Number(q.from) : now();
      const to = q.to ? Number(q.to) : from + 24 * HOUR;
      const kinds = q.kinds ? (q.kinds.split(',') as ScheduleKind[]) : undefined;
      return store.itemsBetween(id, from, to, kinds);
    });

    /** EPG: programmes for every channel in a window (default: next 6 hours). */
    /** Programmes for the guide, a split film as one entry, each stretched over the break after it so they read back to back. Off-air time stays a gap. */
    function guideProgrammes(channelId: string, from: number, to: number) {
      const items = store.itemsBetween(channelId, from, to + 6 * HOUR, ['programme', 'offline']);
      const whole = items
        .map((p) => (p.part ? { ...p, start: p.part.start, end: p.part.end } : p))
        .filter((p, i, all) => !p.part || p.start !== all[i - 1]?.start);
      return whole
        .map((p, i) => (p.kind === 'programme' && whole[i + 1] ? { ...p, end: whole[i + 1].start } : p))
        .filter((p) => p.kind === 'programme' && p.start < to);
    }

    api.get('/api/guide', async (req): Promise<GuideChannel[]> => {
      const q = req.query as { from?: string; to?: string };
      const from = q.from ? Number(q.from) : now();
      const to = q.to ? Number(q.to) : from + 6 * HOUR;
      return store
        .listChannels()
        .filter((c) => c.enabled)
        .map((c) => ({ ...toSummary(c), programmes: guideProgrammes(c.id, from, to) }));
    });
  });

  // ---- Admins only ----

  await server.register(async (admin) => {
    admin.addHook('preHandler', auth.requireAdmin);

    admin.get('/api/settings', async () => store.getSettings());
    admin.put('/api/settings', async (req) => {
      const s = validate.settings(req.body);
      const before = store.getSettings();
      store.saveSettings(s);
      // Theme edits don't touch schedules.
      if (before.adsLibraryId !== s.adsLibraryId || before.buildDays !== s.buildDays)
        for (const c of store.listChannels()) void scheduler.rebuild(c.id);
      return s;
    });

    /** Theme background images. */
    admin.post('/api/admin/uploads/image', async (req) => {
      const file = await req.file();
      if (!file) throw new validate.ValidationError('Attach an image');
      const name = await media.save(file, media.assets, IMAGE_EXT).catch((e: Error) => {
        throw new validate.ValidationError(e.message);
      });
      return { url: `/media/assets/${name}` };
    });

    admin.get('/api/library/views', async (req) => jf.views(req.jellyfinToken, req.user.id));
    admin.get('/api/library/items', async (req) => {
      const q = req.query as { parentId?: string; search?: string };
      if (!q.parentId && !q.search) throw new validate.ValidationError('parentId or search is required');
      return jf.browse(req.jellyfinToken, req.user.id, q.parentId ?? '', q.search?.trim() || undefined);
    });
    admin.get('/api/ads/categories', async () => {
      const ads = await loadAds(jf, store.getSettings().adsLibraryId);
      const tags = new Map<string, number>();
      for (const a of ads) for (const t of a.tags) tags.set(t, (tags.get(t) ?? 0) + 1);
      return [...tags].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
    });

    /** Episodes of a show or season in broadcast order, for choosing a marathon's start. */
    admin.get('/api/library/episodes', async (req) => {
      const { parentId } = req.query as { parentId?: string };
      if (!parentId) throw new validate.ValidationError('parentId is required');
      const items = await jf.descendants(parentId);
      return items
        .filter((i) => i.Type === 'Episode')
        .sort((a, b) => (a.ParentIndexNumber ?? 0) - (b.ParentIndexNumber ?? 0) || (a.IndexNumber ?? 0) - (b.IndexNumber ?? 0))
        .map((i) => ({ id: i.Id, name: i.Name, season: i.ParentIndexNumber, episode: i.IndexNumber }));
    });

    admin.get('/api/library/collections', async () =>
      (await jf.collections()).map((c) => ({ id: c.Id, name: c.Name })),
    );
    /** What an auto channel's collection holds right now. */
    admin.get('/api/library/collections/:id/content', async (req) => collectionContent(jf, (req.params as { id: string }).id));

    admin.get('/api/admin/channels', async () => store.listChannels().map(toPublicChannel));

    admin.get('/api/admin/channels/:id', async (req, reply) => {
      const c = store.getChannel((req.params as { id: string }).id);
      return c ? toPublicChannel(c) : reply.code(404).send({ error: 'No such channel' });
    });

    admin.post('/api/admin/channels', async (req, reply) => {
      const cfg = validate.channelConfig(req.body);
      if (store.numberTaken(cfg.number)) throw new validate.ValidationError(`Channel ${cfg.number} already exists`);
      const c = store.createChannel(cfg);
      void scheduler.rebuild(c.id);
      return reply.code(201).send(toPublicChannel(c));
    });

    admin.put('/api/admin/channels/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!store.getChannel(id)) return reply.code(404).send({ error: 'No such channel' });
      const cfg = validate.channelConfig(req.body);
      if (store.numberTaken(cfg.number, id)) throw new validate.ValidationError(`Channel ${cfg.number} already exists`);
      store.updateChannel(id, cfg);
      void scheduler.rebuild(id);
      return toPublicChannel(store.getChannel(id)!);
    });

    admin.post('/api/admin/channels/:id/assets/:slot', async (req, reply) => {
      const { id, slot } = req.params as { id: string; slot: AssetSlot };
      const c = store.getChannel(id);
      if (!c) return reply.code(404).send({ error: 'No such channel' });
      if (!ASSET_SLOTS[slot]) throw new validate.ValidationError('Unknown upload');
      const file = await req.file();
      if (!file) throw new validate.ValidationError('Attach a file');
      const name = await media.save(file, media.assets, ASSET_SLOTS[slot]).catch((e: Error) => {
        throw new validate.ValidationError(e.message);
      });
      media.remove(media.assets, c.assets[slot] ?? null);
      store.setAsset(id, slot, name);
      return toPublicChannel(store.getChannel(id)!);
    });

    admin.delete('/api/admin/channels/:id/assets/:slot', async (req, reply) => {
      const { id, slot } = req.params as { id: string; slot: AssetSlot };
      const c = store.getChannel(id);
      if (!c) return reply.code(404).send({ error: 'No such channel' });
      media.remove(media.assets, c.assets[slot] ?? null);
      store.setAsset(id, slot, null);
      return toPublicChannel(store.getChannel(id)!);
    });

    admin.delete('/api/admin/channels/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const c = store.getChannel(id);
      if (!c) return reply.code(404).send({ error: 'No such channel' });
      await scheduler.idle(id);
      store.deleteChannel(id);
      media.remove(media.logos, c.logo);
      for (const f of Object.values(c.assets)) media.remove(media.assets, f ?? null);
      for (const i of c.idents) media.remove(media.idents, i.file);
      return reply.code(204).send();
    });

    admin.post('/api/admin/channels/:id/logo', async (req, reply) => {
      const { id } = req.params as { id: string };
      const c = store.getChannel(id);
      if (!c) return reply.code(404).send({ error: 'No such channel' });
      const file = await req.file();
      if (!file) throw new validate.ValidationError('Attach an image');
      const name = await media.save(file, media.logos, IMAGE_EXT).catch((e: Error) => {
        throw new validate.ValidationError(e.message);
      });
      media.remove(media.logos, c.logo);
      store.setLogo(id, name);
      return toPublicChannel(store.getChannel(id)!);
    });

    admin.delete('/api/admin/channels/:id/logo', async (req, reply) => {
      const { id } = req.params as { id: string };
      const c = store.getChannel(id);
      if (!c) return reply.code(404).send({ error: 'No such channel' });
      media.remove(media.logos, c.logo);
      store.setLogo(id, null);
      return toPublicChannel(store.getChannel(id)!);
    });

    admin.post('/api/admin/channels/:id/idents', async (req, reply) => {
      const { id } = req.params as { id: string };
      const c = store.getChannel(id);
      if (!c) return reply.code(404).send({ error: 'No such channel' });
      const file = await req.file();
      if (!file) throw new validate.ValidationError('Attach a video');
      const original = file.filename;
      const name = await media.save(file, media.idents, VIDEO_EXT).catch((e: Error) => {
        throw new validate.ValidationError(e.message);
      });
      let durationMs: number;
      try {
        durationMs = await probeDurationMs(path.join(media.idents, name));
      } catch {
        media.remove(media.idents, name);
        throw new validate.ValidationError('Could not read the video length. Is it a valid video file?');
      }
      store.setIdents(id, [...c.idents, { id: randomUUID(), name: original, file: name, durationMs }]);
      void scheduler.rebuild(id);
      return toPublicChannel(store.getChannel(id)!);
    });

    admin.delete('/api/admin/channels/:id/idents/:identId', async (req, reply) => {
      const { id, identId } = req.params as { id: string; identId: string };
      const c = store.getChannel(id);
      const ident = c?.idents.find((i) => i.id === identId);
      if (!c || !ident) return reply.code(404).send({ error: 'No such ident' });
      store.setIdents(id, c.idents.filter((i) => i.id !== identId));
      await scheduler.rebuild(id);
      media.remove(media.idents, ident.file);
      return toPublicChannel(store.getChannel(id)!);
    });
  });

  // ---- Web player ----

  if (fs.existsSync(path.join(config.webDir, 'index.html'))) {
    await server.register(fastifyStatic, { root: config.webDir, prefix: '/watch/', decorateReply: false });
    server.get('/watch', async (_req, reply) => reply.redirect('/watch/'));
    // TV interface, loaded by the webOS launcher.
    server.get('/tv', async (_req, reply) => reply.redirect('/watch/tv.html'));
    // Phone remote, opened from the QR code on the TV.
    server.get('/remote', async (req, reply) => {
      const code = String((req.query as { code?: string }).code ?? '').replace(/\D/g, '');
      return reply.redirect(`/watch/remote.html${code ? `?code=${code}` : ''}`);
    });
  }

  // ---- Admin web UI ----

  if (fs.existsSync(path.join(config.adminDir, 'index.html'))) {
    await server.register(fastifyStatic, { root: config.adminDir, prefix: '/', wildcard: false });
    server.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/media/') && !req.url.startsWith('/watch') && req.url !== '/tv' && !req.url.startsWith('/remote'))
        return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'Not found' });
    });
  } else {
    server.log.warn({ adminDir: config.adminDir }, 'admin UI not built; serving the API only');
  }

  server.addHook('onClose', async () => {
    scheduler.stop();
    store.db.close();
  });

  return { server, store, scheduler, loudness };
}
