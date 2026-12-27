import Fastify from 'fastify';

/** A tiny fake Jellyfin with two shows, two movies and a tagged ads library. */
const MIN = 60_000;
const ticks = (ms: number) => ms * 10_000;

interface Item {
  Id: string;
  Name: string;
  Type: string;
  ParentId: string;
  IsFolder?: boolean;
  RunTimeTicks?: number;
  SeriesId?: string;
  SeriesName?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
  Tags?: string[];
  Overview?: string;
  Chapters?: { StartPositionTicks: number }[];
}

export function library(): Item[] {
  const items: Item[] = [
    { Id: 'tv', Name: 'TV Shows', Type: 'CollectionFolder', ParentId: 'root', IsFolder: true },
    { Id: 'films', Name: 'Movies', Type: 'CollectionFolder', ParentId: 'root', IsFolder: true },
    { Id: 'adslib', Name: 'Ads', Type: 'CollectionFolder', ParentId: 'root', IsFolder: true },
    { Id: 'showA', Name: 'Show A', Type: 'Series', ParentId: 'tv', IsFolder: true, Overview: 'All about Show A.' },
    { Id: 'showB', Name: 'Show B', Type: 'Series', ParentId: 'tv', IsFolder: true },
    { Id: 'm1', Name: 'Movie One', Type: 'Movie', ParentId: 'films', RunTimeTicks: ticks(90 * MIN), Overview: 'A film.', Chapters: [0, 20, 44, 70].map((m) => ({ StartPositionTicks: ticks(m * MIN) })) },
    { Id: 'm2', Name: 'Movie Two', Type: 'Movie', ParentId: 'films', RunTimeTicks: ticks(100 * MIN) },
    { Id: 'cols', Name: 'Collections', Type: 'CollectionFolder', ParentId: 'root', IsFolder: true },
    { Id: 'col1', Name: 'Classics', Type: 'BoxSet', ParentId: 'cols', IsFolder: true },
  ];
  for (const [show, seasons, eps] of [
    ['showA', [0, 1, 2], 3],
    ['showB', [1], 4],
  ] as const) {
    for (const s of seasons) {
      const sid = `${show}-s${s}`;
      items.push({ Id: sid, Name: s === 0 ? 'Specials' : `Season ${s}`, Type: 'Season', ParentId: show, IsFolder: true, SeriesId: show, IndexNumber: s });
      for (let e = 1; e <= (s === 0 ? 1 : eps); e++)
        items.push({
          Id: `${show}-s${s}e${e}`,
          Name: `${show} S${s}E${e}`,
          Type: 'Episode',
          ParentId: sid,
          RunTimeTicks: ticks(22 * MIN),
          SeriesId: show,
          SeriesName: show === 'showA' ? 'Show A' : 'Show B',
          ParentIndexNumber: s,
          IndexNumber: e,
        });
    }
  }
  const adTags = [['Kids'], ['Kids'], ['Adult'], ['Kids', 'Adult']];
  adTags.forEach((Tags, i) =>
    items.push({ Id: `ad${i + 1}`, Name: `Ad ${i + 1}`, Type: 'Video', ParentId: 'adslib', RunTimeTicks: ticks(30_000), Tags }),
  );
  return items;
}

/** Collection members: in Jellyfin these live elsewhere but list under the collection. */
export const LINKS: Record<string, string[]> = { col1: ['showB', 'm2'] };

export const USERS = {
  admin: { Id: 'u-admin', Name: 'admin', Policy: { IsAdministrator: true }, token: 'tok-admin' },
  viewer: { Id: 'u-viewer', Name: 'viewer', Policy: { IsAdministrator: false }, token: 'tok-viewer' },
};
export const API_KEY = 'server-api-key';

export async function startMockJellyfin() {
  const items = library();
  const app = Fastify();
  const tokenOf = (h?: string) => /Token="([^"]+)"/.exec(h ?? '')?.[1];
  /** Device id of each sign-in, in order. */
  const loginDevices: string[] = [];
  const userByToken = (t?: string) => Object.values(USERS).find((u) => u.token === t);
  const isUnder = (item: Item, ancestor: string): boolean => {
    let p = item.ParentId;
    while (p && p !== 'root') {
      if (p === ancestor) return true;
      p = items.find((i) => i.Id === p)?.ParentId ?? '';
    }
    return false;
  };

  app.post('/Users/AuthenticateByName', async (req, reply) => {
    const { Username, Pw } = req.body as { Username: string; Pw: string };
    const u = Object.values(USERS).find((x) => x.Name === Username);
    if (!u || Pw !== 'pw') return reply.code(401).send();
    loginDevices.push(/DeviceId="([^"]+)"/.exec(req.headers.authorization ?? '')?.[1] ?? '');
    const { token, ...User } = u;
    return { AccessToken: token, User };
  });

  app.addHook('preHandler', async (req, reply) => {
    if (req.url.startsWith('/Users/AuthenticateByName')) return;
    const t = tokenOf(req.headers.authorization);
    if (t !== API_KEY && !userByToken(t)) return reply.code(401).send();
  });

  app.get('/Users/Me', async (req, reply) => {
    const u = userByToken(tokenOf(req.headers.authorization));
    if (!u) return reply.code(400).send();
    const { token, ...rest } = u;
    return rest;
  });

  app.get('/Users', async (req, reply) => {
    if (tokenOf(req.headers.authorization) !== API_KEY && !userByToken(tokenOf(req.headers.authorization))?.Policy.IsAdministrator) return reply.code(403).send();
    return Object.values(USERS).map(({ token, ...u }) => u);
  });

  app.get('/UserViews', async () => ({ Items: items.filter((i) => i.ParentId === 'root') }));

  app.get('/Items', async (req) => {
    const q = req.query as Record<string, string>;
    let out = items.filter((i) => i.ParentId !== 'root');
    if (q.Ids) {
      const ids = q.Ids.split(',');
      out = out.filter((i) => ids.includes(i.Id));
    }
    // Like Jellyfin, collection members only list when the query names a user.
    if (q.ParentId && LINKS[q.ParentId] && q.Recursive !== 'true') out = q.userId ? out.filter((i) => LINKS[q.ParentId].includes(i.Id)) : [];
    else if (q.ParentId) out = out.filter((i) => (q.Recursive === 'true' ? isUnder(i, q.ParentId) : i.ParentId === q.ParentId));
    if (q.IncludeItemTypes) {
      const types = q.IncludeItemTypes.split(',');
      out = out.filter((i) => types.includes(i.Type));
    }
    if (q.SearchTerm) out = out.filter((i) => i.Name.toLowerCase().includes(q.SearchTerm.toLowerCase()));
    return { Items: out.map(({ ParentId, ...i }) => ({ ...i, Tags: q.Fields?.includes('Tags') ? i.Tags : undefined, Overview: q.Fields?.includes('Overview') ? i.Overview : undefined, Chapters: q.Fields?.includes('Chapters') ? i.Chapters : undefined })) };
  });

  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address() as { port: number };
  return { url: `http://127.0.0.1:${addr.port}`, loginDevices, close: () => app.close() };
}
