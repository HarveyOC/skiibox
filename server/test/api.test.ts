import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SkiifaxPage, Channel, NowPlaying, ScheduleItem } from '@skiibox/shared';
import { buildApp, type App } from '../src/app.js';
import * as validate from '../src/validate.js';
import { fakeSources } from './skiifaxData.js';
import { API_KEY, startMockJellyfin } from './mockJellyfin.js';

const MIN = 60_000;
let clock = Date.UTC(2026, 11, 14, 18, 5);
let jf: Awaited<ReturnType<typeof startMockJellyfin>>;
let app: App;
let dataDir: string;
let adminToken: string;
let viewerToken: string;

const req = (method: string, url: string, token?: string, payload?: unknown) =>
  app.server.inject({ method: method as any, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });

function multipart(field: string, filename: string, content: Buffer) {
  const boundary = '----skiibox';
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization: `Bearer ${adminToken}` } };
}

beforeAll(async () => {
  jf = await startMockJellyfin();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skiibox-'));
  app = await buildApp(
    {
      port: 0,
      dataDir,
      adminDir: path.join(dataDir, 'no-admin'),
      webDir: path.join(dataDir, 'no-web'),
      jellyfinUrl: jf.url,
      jellyfinApiKey: API_KEY,
      timeZone: 'Europe/London',
      topUpIntervalMs: 0,
    },
    // ad1 is loud (-14 LUFS), the rest sit at programme level.
    { logger: false, now: () => clock, skiifaxFetch: fakeSources, measure: async (input) => (input.includes('/Videos/ad1/') ? -14 : -24) },
  );
  adminToken = (await req('POST', '/api/auth/login', undefined, { username: 'admin', password: 'pw' })).json().token;
  viewerToken = (await req('POST', '/api/auth/login', undefined, { username: 'viewer', password: 'pw' })).json().token;
});

afterAll(async () => {
  await app.server.close();
  await jf.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('auth', () => {
  it('gives each person on each TV their own Jellyfin device id', async () => {
    const signIn = async (username: string, deviceId: string) => {
      await req('POST', '/api/auth/login', undefined, { username, password: 'pw', deviceId });
      return jf.loginDevices.at(-1);
    };
    const first = await signIn('admin', 'tv1');
    expect(await signIn('admin', 'tv1')).toBe(first);
    expect(new Set([first, await signIn('viewer', 'tv1'), await signIn('admin', 'tv2')]).size).toBe(3);
  });

  it('rejects a bad password', async () => {
    expect((await req('POST', '/api/auth/login', undefined, { username: 'admin', password: 'nope' })).statusCode).toBe(401);
  });
  it('requires a token', async () => {
    expect((await req('GET', '/api/channels')).statusCode).toBe(401);
  });
  it('lets viewers watch but not edit', async () => {
    expect((await req('GET', '/api/channels', viewerToken)).statusCode).toBe(200);
    expect((await req('GET', '/api/admin/channels', viewerToken)).statusCode).toBe(403);
  });
  it('reports the user', async () => {
    expect((await req('GET', '/api/auth/me', adminToken)).json()).toEqual({ id: 'u-admin', name: 'admin', isAdmin: true });
  });
});

describe('library browsing', () => {
  it('lists libraries and drills into shows', async () => {
    const views = (await req('GET', '/api/library/views', adminToken)).json();
    expect(views.map((v: any) => v.id)).toContain('tv');
    const shows = (await req('GET', '/api/library/items?parentId=tv', adminToken)).json();
    expect(shows.map((s: any) => s.name)).toEqual(['Show A', 'Show B']);
    const seasons = (await req('GET', '/api/library/items?parentId=showA', adminToken)).json();
    expect(seasons).toHaveLength(3);
  });
  it('searches', async () => {
    const r = (await req('GET', '/api/library/items?search=movie', adminToken)).json();
    expect(r.map((i: any) => i.id).sort()).toEqual(['m1', 'm2']);
  });
  it("redirects artwork to the show's images for an episode", async () => {
    const r = await req('GET', '/api/art/showA-s1e2/backdrop');
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toMatch(/\/Items\/showA\/Images\/Backdrop\?maxWidth=1280/);
    expect((await req('GET', '/api/art/m1/logo')).headers.location).toMatch(/\/Items\/m1\/Images\/Logo/);
    expect((await req('GET', '/api/art/m1/nope')).statusCode).toBe(404);
    expect((await req('GET', '/api/art/missing/poster')).statusCode).toBe(404);
  });
  it("gives a programme's description, falling back to its show's", async () => {
    expect((await req('GET', '/api/info/m1', viewerToken)).json()).toEqual({ overview: 'A film.', from: 'item' });
    expect((await req('GET', '/api/info/showA-s1e2', viewerToken)).json()).toEqual({ overview: 'All about Show A.', from: 'show' });
    expect((await req('GET', '/api/info/missing', viewerToken)).statusCode).toBe(404);
  });
});

describe('channels and schedule', () => {
  let channel: Channel;

  it('saves settings and lists ad categories', async () => {
    expect((await req('PUT', '/api/settings', adminToken, { adsLibraryId: 'adslib', buildDays: 7 })).statusCode).toBe(200);
    const cats = (await req('GET', '/api/ads/categories', adminToken)).json();
    expect(cats).toEqual([
      { name: 'Adult', count: 2 },
      { name: 'Kids', count: 3 },
    ]);
  });

  it('validates channel input', async () => {
    const r = await req('POST', '/api/admin/channels', adminToken, { name: 'x' });
    expect(r.statusCode).toBe(400);
  });

  it('creates a channel and builds 7 days ahead', async () => {
    const r = await req('POST', '/api/admin/channels', adminToken, {
      number: 1,
      name: 'Kids TV',
      sortMode: 'cyclic',
      content: [
        { itemId: 'showA', type: 'Series', name: 'Show A', weight: 50 },
        { itemId: 'showB-s1', type: 'Season', name: 'Season 1', seriesId: 'showB', seriesName: 'Show B', weight: 50 },
        { itemId: 'm1', type: 'Movie', name: 'Movie One', weight: 50 },
      ],
      breaks: { enabled: true, alignment: 30, adCategories: ['Kids'], identPosition: 'none', bumperSeconds: 10 },
    });
    expect(r.statusCode).toBe(201);
    channel = r.json();
    await app.scheduler.idle(channel.id);

    const sched: ScheduleItem[] = (await req('GET', `/api/channels/${channel.id}/schedule?from=${clock}&to=${clock + 8 * 24 * 60 * MIN}`, viewerToken)).json();
    expect(sched[0].start).toBe(clock);
    expect(sched[sched.length - 1].end).toBeGreaterThanOrEqual(clock + 7 * 24 * 60 * MIN);
    for (let i = 1; i < sched.length; i++) expect(sched[i].start).toBe(sched[i - 1].end);
    // Specials excluded, only Kids ads used.
    expect(sched.some((s) => s.jellyfinId === 'showA-s0e1')).toBe(false);
    const adIds = new Set(sched.filter((s) => s.kind === 'ad').map((s) => s.jellyfinId));
    expect(adIds.has('ad3')).toBe(false);
    expect(adIds.size).toBeGreaterThan(0);
    // Ads are measured in the background; a loud one comes back turned down by 10 dB.
    await app.loudness.idle();
    const again: ScheduleItem[] = (await req('GET', `/api/channels/${channel.id}/schedule?from=${clock}&to=${clock + 24 * 60 * MIN}`, viewerToken)).json();
    const ad1 = again.find((s) => s.jellyfinId === 'ad1');
    const other = again.find((s) => s.kind === 'ad' && s.jellyfinId !== 'ad1');
    if (ad1) expect(ad1.gain).toBeCloseTo(0.316, 2);
    expect(other?.gain).toBe(1);
    expect(again.find((s) => s.kind === 'programme')?.gain).toBeUndefined();
    // Programmes after the first start on :00 or :30.
    for (const p of sched.filter((s) => s.kind === 'programme').slice(1)) expect(p.start % (30 * MIN)).toBe(0);
  });

  it('tells clients what is on now and the offset', async () => {
    clock += 10 * MIN;
    const now: NowPlaying = (await req('GET', `/api/channels/${channel.id}/now`, viewerToken)).json();
    expect(now.item?.kind).toBe('programme');
    expect(now.offsetMs).toBe(10 * MIN);
    expect(now.upcoming.length).toBeGreaterThan(0);
    expect(now.upcoming[0].start).toBe(now.item!.end);
  });

  it('serves a guide with programmes only', async () => {
    const guide = (await req('GET', '/api/guide', viewerToken)).json();
    expect(guide).toHaveLength(1);
    expect(guide[0].programmes.every((p: ScheduleItem) => p.kind === 'programme')).toBe(true);
    // Breaks are folded into the programme before them, so the guide reads back to back.
    const progs: ScheduleItem[] = guide[0].programmes;
    for (let i = 1; i < progs.length; i++) expect(progs[i].start).toBe(progs[i - 1].end);
  });

  it('rebuilds after an edit without cutting what is airing', async () => {
    const before: NowPlaying = (await req('GET', `/api/channels/${channel.id}/now`, viewerToken)).json();
    const r = await req('PUT', `/api/admin/channels/${channel.id}`, adminToken, {
      ...channel,
      sortMode: 'random',
      content: [{ itemId: 'm2', type: 'Movie', name: 'Movie Two', weight: 50 }],
    });
    expect(r.statusCode).toBe(200);
    await app.scheduler.idle(channel.id);
    const after: NowPlaying = (await req('GET', `/api/channels/${channel.id}/now`, viewerToken)).json();
    expect(after.item?.id).toBe(before.item?.id);
    const nextProg = after.upcoming.find((u) => u.kind === 'programme');
    expect(nextProg?.jellyfinId).toBe('m2');
  });

  it('splits a film at its chapters, and shows it once in the guide', async () => {
    const made = await req('POST', '/api/admin/channels', adminToken, {
      number: 77,
      name: 'Films',
      content: ['m1', 'm2'].map((itemId) => ({ itemId, type: 'Movie', name: itemId, weight: 50 })),
      breaks: { enabled: true, alignment: 5, adCategories: ['Kids'], filmBreaks: 1 },
    });
    const { id } = made.json() as Channel;
    await app.scheduler.idle(id);
    const start = clock;
    const items = async (): Promise<ScheduleItem[]> => (await req('GET', `/api/channels/${id}/schedule?from=${start}&to=${start + 24 * 60 * MIN}`, viewerToken)).json();
    const parts = (await items()).filter((i) => i.part);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.jellyfinId === 'm1')).toBe(true); // Movie Two has no chapters.
    const [a, b] = parts;
    expect(b.part!.offsetMs).toBe(44 * MIN);

    // During the break, saving the channel keeps the rest of the film.
    clock = a.end + 1000;
    const guide: ScheduleItem[] = (await req('GET', '/api/guide', viewerToken)).json().find((c: any) => c.id === id).programmes;
    expect(guide[0]).toMatchObject({ jellyfinId: 'm1', start: a.start });
    expect(guide[1].jellyfinId).toBe('m2');
    expect(guide[0].end).toBe(guide[1].start);
    await req('PUT', `/api/admin/channels/${id}`, adminToken, made.json());
    await app.scheduler.idle(id);
    expect((await items()).some((i) => i.id === b.id)).toBe(true);

    clock = start;
    await req('DELETE', `/api/admin/channels/${id}`, adminToken);
  });

  it('rejects a duplicate channel number', async () => {
    const r = await req('POST', '/api/admin/channels', adminToken, { number: 1, name: 'Dup' });
    expect(r.statusCode).toBe(400);
  });

  it('uploads a logo and serves it', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const { body, headers } = multipart('file', 'logo.png', png);
    const r = await app.server.inject({ method: 'POST', url: `/api/admin/channels/${channel.id}/logo`, payload: body, headers });
    expect(r.statusCode).toBe(200);
    const logoUrl = r.json().logoUrl;
    expect(logoUrl).toMatch(/^\/media\/logos\/.+\.png$/);
    expect((await app.server.inject({ method: 'GET', url: logoUrl })).statusCode).toBe(200);
  });

  it('uploads an ident, reads its length and uses it in breaks', async () => {
    const file = path.join(dataDir, 'ident.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:d=5', '-c:v', 'libx264', '-y', file]);
    const { body, headers } = multipart('file', 'my ident.mp4', fs.readFileSync(file));
    const r = await app.server.inject({ method: 'POST', url: `/api/admin/channels/${channel.id}/idents`, payload: body, headers });
    expect(r.statusCode).toBe(200);
    const ident = r.json().idents[0];
    expect(ident).toMatchObject({ name: 'my ident.mp4' });
    expect(Math.abs(ident.durationMs - 5000)).toBeLessThan(200);

    await req('PUT', `/api/admin/channels/${channel.id}`, adminToken, {
      ...channel,
      breaks: { ...channel.breaks, identPosition: 'start' },
    });
    await app.scheduler.idle(channel.id);
    const sched: ScheduleItem[] = (await req('GET', `/api/channels/${channel.id}/schedule?kinds=ident`, viewerToken)).json();
    expect(sched.length).toBeGreaterThan(0);
    expect((await app.server.inject({ method: 'GET', url: sched[0].mediaUrl! })).statusCode).toBe(200);
  });

  it('rejects a non-video ident', async () => {
    const { body, headers } = multipart('file', 'notes.txt', Buffer.from('hi'));
    const r = await app.server.inject({ method: 'POST', url: `/api/admin/channels/${channel.id}/idents`, payload: body, headers });
    expect(r.statusCode).toBe(400);
  });

  it('deletes a channel and its files', async () => {
    expect((await req('DELETE', `/api/admin/channels/${channel.id}`, adminToken)).statusCode).toBe(204);
    expect((await req('GET', '/api/channels', viewerToken)).json()).toEqual([]);
    expect(fs.readdirSync(path.join(dataDir, 'idents'))).toEqual([]);
    expect(fs.readdirSync(path.join(dataDir, 'logos'))).toEqual([]);
  });

  it("lists a collection's shows and movies", async () => {
    expect((await req('GET', '/api/library/collections/col1/content', adminToken)).json()).toEqual([
      { itemId: 'showB', type: 'Series', name: 'Show B', weight: 50, collectionIds: ['col1'] },
      { itemId: 'm2', type: 'Movie', name: 'Movie Two', weight: 50, collectionIds: ['col1'] },
    ]);
  });

  it('swaps a collection saved as one entry for its shows and movies', async () => {
    const box = { itemId: 'col1', type: 'BoxSet', name: 'Classics', weight: 80, seasonal: { from: '12-01', to: '12-31' } };
    const r = await req('POST', '/api/admin/channels', adminToken, {
      number: 7,
      name: 'Classics',
      content: [{ itemId: 'm2', type: 'Movie', name: 'Movie Two', weight: 20 }, box],
      blocks: [{ kind: 'swap', day: 1, start: 0, duration: 60, content: [box] }],
    });
    const { id } = r.json() as Channel;
    await app.scheduler.idle(id);
    const c: Channel = (await req('GET', `/api/admin/channels/${id}`, adminToken)).json();
    expect(c.content).toEqual([
      { itemId: 'm2', type: 'Movie', name: 'Movie Two', weight: 20, collectionIds: ['col1'] },
      { itemId: 'showB', type: 'Series', name: 'Show B', weight: 80, seasonal: box.seasonal, collectionIds: ['col1'] },
    ]);
    expect(c.blocks[0].content.map((x) => x.itemId)).toEqual(['showB', 'm2']);
    // Saving it again keeps which collection each item came from.
    await req('PUT', `/api/admin/channels/${id}`, adminToken, c);
    await app.scheduler.idle(id);
    expect((await req('GET', `/api/admin/channels/${id}`, adminToken)).json().content).toEqual(c.content);
  });

  it('converts a channel that followed a collection when the server starts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skiibox-'));
    const config = { port: 0, dataDir: dir, adminDir: path.join(dir, 'x'), webDir: path.join(dir, 'x'), jellyfinUrl: jf.url, jellyfinApiKey: API_KEY, timeZone: 'Europe/London', topUpIntervalMs: 0 };
    const opts = { logger: false, now: () => clock, skiifaxFetch: fakeSources, measure: async () => -24 };
    const old = await buildApp(config, opts);
    const { id } = old.store.createChannel({ ...validate.channelConfig({ number: 1, name: 'Old', enabled: false }), autoCollectionId: 'col1' } as any);
    await old.server.close();

    const next = await buildApp(config, opts);
    await next.scheduler.topUpAll();
    const c = next.store.getChannel(id)!;
    expect(c).not.toHaveProperty('autoCollectionId');
    expect(c.content.map((x) => [x.itemId, x.collectionIds])).toEqual([['showB', ['col1']], ['m2', ['col1']]]);
    await next.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('saves time slots, marathons and blocks, and builds with them', async () => {
    const show = { itemId: 'showB', type: 'Series', name: 'Show B', weight: 50 };
    const r = await req('POST', '/api/admin/channels', adminToken, {
      number: 8,
      name: 'Rules',
      content: [{ itemId: 'showA', type: 'Series', name: 'Show A', weight: 50 }],
      timeSlots: [{ days: [1, 2], time: 19 * 60, content: [show], end: 'natural', start: 'hard' }],
      marathons: [{ content: [show], time: 21 * 60, repeat: { every: 'day' }, length: { kind: 'episodes', value: 2 }, startFrom: 'last' }],
      blocks: [{ kind: 'offline', day: 1, start: 23 * 60, duration: 60 }],
    });
    expect(r.statusCode).toBe(201);
    const c: Channel = r.json();
    expect(c.timeSlots[0].id).toBeTruthy();
    expect(c.blocks[0].content).toEqual([]);
    await app.scheduler.idle(c.id);
    const day = Date.UTC(2026, 11, 14);
    const sched: ScheduleItem[] = (await req('GET', `/api/channels/${c.id}/schedule?from=${day}&to=${day + 24 * 60 * MIN}`, viewerToken)).json();
    const at = (h: number) => sched.find((s) => s.start === day + h * 60 * MIN);
    expect(at(19)?.jellyfinId).toMatch(/^showB-/);
    expect(at(21)?.jellyfinId).toMatch(/^showB-/);
    expect(at(23)?.kind).toBe('offline');

    const bad = await req('POST', '/api/admin/channels', adminToken, { number: 9, name: 'Bad', timeSlots: [{ days: [1], time: 19 * 60 + 10, content: [show] }] });
    expect(bad.statusCode).toBe(400);
  });

  it('uploads a radio image', async () => {
    const r = await req('POST', '/api/admin/channels', adminToken, { number: 10, name: 'Radio', kind: 'radio', radioDisplay: 'image' });
    const c: Channel = r.json();
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    const m = multipart('file', 'bg.png', png);
    const up = await app.server.inject({ method: 'POST', url: `/api/admin/channels/${c.id}/assets/radioImage`, payload: m.body, headers: m.headers });
    expect(up.statusCode).toBe(200);
    const url = up.json().assets.radioImage;
    expect((await app.server.inject({ method: 'GET', url })).statusCode).toBe(200);
    const list = (await req('GET', '/api/channels', viewerToken)).json();
    expect(list.find((x: Channel) => x.id === c.id).assets.radioImage).toBe(url);
    const bad = multipart('file', 'x.exe', png);
    expect((await app.server.inject({ method: 'POST', url: `/api/admin/channels/${c.id}/assets/radioImage`, payload: bad.body, headers: bad.headers })).statusCode).toBe(400);
  });

  it('serves themes and saves designer themes', async () => {
    const t = (await req('GET', '/api/themes', viewerToken)).json();
    expect(t.defaultThemeId).toBe('modern');
    expect(t.themes.map((x: any) => x.id)).toEqual(['modern', 'classic']);
    const s = (await req('GET', '/api/settings', adminToken)).json();
    const mine = { ...t.themes[1], id: 'mine', name: 'Mine', builtIn: undefined, colours: { ...t.themes[1].colours, accent: '#ff0000' } };
    const put = await req('PUT', '/api/settings', adminToken, { ...s, themes: [mine], defaultThemeId: 'mine' });
    expect(put.statusCode).toBe(200);
    const t2 = (await req('GET', '/api/themes', viewerToken)).json();
    expect(t2.defaultThemeId).toBe('mine');
    expect(t2.themes[2].colours.accent).toBe('#ff0000');
    const bad = await req('PUT', '/api/settings', adminToken, { ...s, themes: [{ ...mine, colours: { accent: 'red' } }] });
    expect(bad.statusCode).toBe(400);
  });

  it('gives channel screen settings to clients and serves now-playing at a chosen time', async () => {
    const list = (await req('GET', '/api/channels', viewerToken)).json();
    expect(list[0].screen.watermark.corner).toBe('tr');
    const later = clock + 3 * 60 * MIN;
    const np = (await req('GET', `/api/channels/${list[0].id}/now?at=${later}`, viewerToken)).json();
    expect(np.item.start).toBeLessThanOrEqual(later);
    expect(np.item.end).toBeGreaterThan(later);
  });

  it('keeps each viewer\'s own settings', async () => {
    expect((await req('GET', '/api/me/prefs', viewerToken)).json()).toMatchObject({ skipAds: false, watermark: true });
    await req('PUT', '/api/me/prefs', viewerToken, { skipAds: true, watermark: false, themeId: 'classic' });
    expect((await req('GET', '/api/me/prefs', viewerToken)).json()).toMatchObject({ skipAds: true, watermark: false, themeId: 'classic' });
    expect((await req('GET', '/api/me/prefs', adminToken)).json().skipAds).toBe(false);
  });

  it('pairs a phone remote by code', async () => {
    expect((await req('POST', '/api/remote/register', undefined, {})).statusCode).toBe(401);
    const tv = (await req('POST', '/api/remote/register', viewerToken, {})).json();
    expect(tv.code).toMatch(/^\d{6}$/);
    const bad = await req('POST', '/api/remote/join', undefined, { code: tv.code === '123456' ? '654321' : '123456' });
    expect(bad.statusCode).toBe(404);
    const ok = await req('POST', '/api/remote/join', undefined, { code: tv.code });
    const { remote } = ok.json();
    expect(remote).toBeTruthy();
    expect((await req('POST', '/api/remote/send', undefined, { remote, key: 'guide' })).statusCode).toBe(204);
    expect((await req('POST', '/api/remote/send', undefined, { remote, key: 'rm -rf' })).statusCode).toBe(400);
    expect((await req('POST', '/api/remote/send', undefined, { remote: 'x', key: 'ok' })).statusCode).toBe(404);
  });
});

describe('skiifax', () => {
  it("shows each viewer their own town's forecast", async () => {
    const forecast = async (token: string) =>
      (await req('GET', '/api/skiifax', token))
        .json()
        .find((p: SkiifaxPage) => p.number === 401)
        .subpages[0].text.map((t: { text: string }) => t.text);
    expect(await forecast(viewerToken)).toContain('London 5-day forecast');
    const towns = (await req('GET', '/api/towns?q=Perth', viewerToken)).json();
    expect(towns[1]).toEqual({ name: 'Perth', lat: 56.4, lon: -3.43, region: 'Perth and Kinross, Scotland, United Kingdom' });
    expect((await req('GET', '/api/towns?q=zzqq', viewerToken)).json()).toEqual([]);
    const prefs = (await req('GET', '/api/me/prefs', viewerToken)).json();
    await req('PUT', '/api/me/prefs', viewerToken, { ...prefs, weatherTown: towns[1] });
    expect((await req('GET', '/api/me/prefs', viewerToken)).json().weatherTown).toEqual({ name: 'Perth', lat: 56.4, lon: -3.43 });
    expect(await forecast(viewerToken)).toContain('Perth 5-day forecast');
    expect(await forecast(adminToken)).toContain('London 5-day forecast');
    expect((await req('PUT', '/api/me/prefs', viewerToken, { weatherTown: { name: 'X', lat: 999, lon: 0 } })).statusCode).toBe(400);
  });
});
