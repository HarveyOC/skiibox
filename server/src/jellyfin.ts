import { createHash } from 'node:crypto';
import type { AuthUser, LibraryItem } from '@skiibox/shared';

const CLIENT = 'skiibox';
const DEVICE = 'skiibox-server';
const DEVICE_ID = 'skiibox-server';
const VERSION = '0.1.0';

/** Raw Jellyfin BaseItemDto fields we use. */
export interface JfItem {
  Id: string;
  Name: string;
  Type: string;
  RunTimeTicks?: number;
  SeriesId?: string;
  SeriesName?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
  IsFolder?: boolean;
  ChildCount?: number;
  Tags?: string[];
  Overview?: string;
  Chapters?: { StartPositionTicks: number }[];
}

export class JellyfinError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

function authHeader(token?: string, deviceId = DEVICE_ID): string {
  let h = `MediaBrowser Client="${CLIENT}", Device="${DEVICE}", DeviceId="${deviceId}", Version="${VERSION}"`;
  if (token) h += `, Token="${token}"`;
  return h;
}

export const ticksToMs = (ticks?: number) => (ticks ? Math.round(ticks / 10_000) : 0);

const MEDIA_TYPES = 'Episode,Movie,Audio,MusicVideo,Video';

export class Jellyfin {
  constructor(
    private baseUrl: string,
    private apiKey: string,
  ) {}

  private async request<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(this.baseUrl + path, {
      ...init,
      headers: {
        Authorization: authHeader(token),
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) throw new JellyfinError(`Jellyfin ${res.status} on ${path.split('?')[0]}`, res.status);
    return (await res.json()) as T;
  }

  private items(params: Record<string, string | undefined>, token = this.apiKey) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, v);
    return this.request<{ Items: JfItem[] }>(`/Items?${qs}`, token).then((r) => r.Items);
  }

  // ---- Users ----

  /**
   * Jellyfin keeps one sign-in per device id, so each person on each TV or browser needs their own.
   * `clientDevice` is the id the client made up for itself.
   */
  async login(username: string, password: string, clientDevice?: string): Promise<{ token: string; user: AuthUser }> {
    const deviceId = clientDevice && `skiibox-${createHash('sha256').update(`${clientDevice}\n${username.toLowerCase()}`).digest('hex').slice(0, 32)}`;
    const res = await fetch(this.baseUrl + '/Users/AuthenticateByName', {
      method: 'POST',
      headers: { Authorization: authHeader(undefined, deviceId || undefined), 'Content-Type': 'application/json' },
      body: JSON.stringify({ Username: username, Pw: password }),
    });
    if (!res.ok) throw new JellyfinError('Sign-in failed', res.status === 401 ? 401 : 502);
    const body = (await res.json()) as {
      AccessToken: string;
      User: { Id: string; Name: string; Policy?: { IsAdministrator?: boolean } };
    };
    return {
      token: body.AccessToken,
      user: { id: body.User.Id, name: body.User.Name, isAdmin: !!body.User.Policy?.IsAdministrator },
    };
  }

  async me(token: string): Promise<AuthUser> {
    const u = await this.request<{ Id: string; Name: string; Policy?: { IsAdministrator?: boolean } }>(
      '/Users/Me',
      token,
    );
    return { id: u.Id, name: u.Name, isAdmin: !!u.Policy?.IsAdministrator };
  }

  // ---- Browsing for the channel builder (as the signed-in admin) ----

  async views(token: string, userId: string): Promise<LibraryItem[]> {
    const r = await this.request<{ Items: JfItem[] }>(`/UserViews?userId=${encodeURIComponent(userId)}`, token);
    return r.Items.map(toLibraryItem);
  }

  async browse(token: string, userId: string, parentId: string, search?: string): Promise<LibraryItem[]> {
    const items = await this.items(
      search
        ? {
            userId,
            ParentId: parentId || undefined,
            SearchTerm: search,
            Recursive: 'true',
            IncludeItemTypes: 'Series,Season,Movie,BoxSet,Playlist,MusicAlbum,Episode,Audio,MusicVideo',
            Limit: '100',
            Fields: 'ChildCount',
          }
        : { userId, ParentId: parentId, SortBy: 'ParentIndexNumber,IndexNumber,SortName', Fields: 'ChildCount' },
      token,
    );
    return items.map(toLibraryItem);
  }

  // ---- Schedule building (server API key) ----

  /** Every playable item under a container, recursively. */
  descendants(parentId: string, opts: { sortByEpisode?: boolean; fields?: string } = {}): Promise<JfItem[]> {
    return this.items({
      ParentId: parentId,
      Recursive: 'true',
      IncludeItemTypes: MEDIA_TYPES,
      SortBy: opts.sortByEpisode ? 'SeriesSortName,ParentIndexNumber,IndexNumber,SortName' : undefined,
      Fields: opts.fields,
    });
  }

  /**
   * Jellyfin only lists a collection's or playlist's members when the query names a user, so the server
   * reads them as the first administrator (they can see the whole library).
   */
  private libraryUser?: Promise<string | undefined>;
  private libraryUserId(): Promise<string | undefined> {
    this.libraryUser ??= this.request<{ Id: string; Policy?: { IsAdministrator?: boolean; IsDisabled?: boolean } }[]>('/Users', this.apiKey)
      .then((users) => (users.find((u) => u.Policy?.IsAdministrator && !u.Policy?.IsDisabled) ?? users[0])?.Id)
      .catch((err) => {
        this.libraryUser = undefined;
        throw err;
      });
    return this.libraryUser;
  }

  /** Direct children of a folder or collection, any type. */
  async children(parentId: string): Promise<JfItem[]> {
    return this.items({ ParentId: parentId, SortBy: 'SortName', userId: await this.libraryUserId() });
  }

  /** Collections (BoxSets), for auto channels. */
  collections(): Promise<JfItem[]> {
    return this.items({ IncludeItemTypes: 'BoxSet', Recursive: 'true', SortBy: 'SortName' });
  }

  /** Playlist entries in playlist order. */
  async playlistItems(playlistId: string): Promise<JfItem[]> {
    return this.items({ ParentId: playlistId, IncludeItemTypes: MEDIA_TYPES, userId: await this.libraryUserId() });
  }

  /** One item with its description. */
  async withOverview(id: string): Promise<JfItem | undefined> {
    return (await this.items({ Ids: id, Fields: 'Overview' }))[0];
  }

  async byIds(ids: string[], fields?: string): Promise<JfItem[]> {
    const out: JfItem[] = [];
    for (let i = 0; i < ids.length; i += 100) out.push(...(await this.items({ Ids: ids.slice(i, i + 100).join(','), Fields: fields })));
    return out;
  }
}

function toLibraryItem(i: JfItem): LibraryItem {
  return {
    id: i.Id,
    name: i.Name,
    type: i.Type,
    hasChildren: !!i.IsFolder,
    seriesId: i.SeriesId,
    seriesName: i.SeriesName,
    season: i.ParentIndexNumber,
    episode: i.IndexNumber,
    runtimeMs: i.RunTimeTicks ? ticksToMs(i.RunTimeTicks) : undefined,
  };
}
