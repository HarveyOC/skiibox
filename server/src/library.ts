import type { ChannelConfig, ContentSelection } from '@skiibox/shared';
import type { EngineItem, Group, GroupKind } from './engine/types.js';
import { type Jellyfin, type JfItem, ticksToMs } from './jellyfin.js';

function toEngineItem(i: JfItem): EngineItem {
  return {
    id: i.Id,
    name: i.Name,
    type: i.Type,
    runtimeMs: ticksToMs(i.RunTimeTicks),
    seriesName: i.SeriesName ?? null,
    season: i.ParentIndexNumber ?? null,
    episode: i.IndexNumber ?? null,
  };
}

const byEpisode = (a: EngineItem, b: EngineItem) =>
  (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0) || a.name.localeCompare(b.name);

/** Every playable item in a collection: its shows' episodes, its movies, and so on. */
async function collectionItems(jf: Jellyfin, id: string): Promise<EngineItem[]> {
  const out: EngineItem[] = [];
  for (const child of await jf.children(id)) {
    if (child.Type === 'Series') out.push(...(await jf.descendants(child.Id)).map(toEngineItem).sort(byEpisode));
    else if (child.IsFolder) out.push(...(await jf.descendants(child.Id)).map(toEngineItem));
    else out.push(toEngineItem(child));
  }
  return out;
}

/** An auto channel's content: each show, movie or item in the collection, at the default weight. */
export async function collectionContent(jf: Jellyfin, id: string): Promise<ContentSelection[]> {
  return (await jf.children(id)).map((c) => ({ itemId: c.Id, type: c.Type, name: c.Name, weight: 50 }));
}

/** The channel's main content, following its collection for auto channels. */
export async function resolveGroups(jf: Jellyfin, cfg: ChannelConfig): Promise<Group[]> {
  const content = cfg.autoCollectionId ? await collectionContent(jf, cfg.autoCollectionId) : cfg.content;
  return resolveSelections(jf, content, cfg.includeSpecials);
}

/**
 * Turns ticked selections into schedulable groups.
 * Shows are re-read on every build, so new episodes of a ticked show join automatically.
 */
export async function resolveSelections(jf: Jellyfin, content: ContentSelection[], includeSpecials: boolean): Promise<Group[]> {
  const groups = new Map<string, Group>();
  let sel!: ContentSelection;
  const add = (key: string, name: string, kind: GroupKind, weight: number, items: EngineItem[]) => {
    const g = groups.get(key);
    if (g) {
      g.weight = Math.max(g.weight, weight);
      const seen = new Set(g.items.map((i) => i.id));
      g.items.push(...items.filter((i) => !seen.has(i.id)));
    } else
      groups.set(key, {
        key,
        name,
        kind,
        weight,
        items: [...items],
        ...(sel.hours ? { hours: sel.hours } : {}),
        ...(sel.seasonal ? { seasonal: sel.seasonal } : {}),
      });
  };

  const singles = content.filter((s) => ['Episode', 'Movie', 'Audio', 'MusicVideo', 'Video'].includes(s.type));
  const singleItems = new Map((await jf.byIds(singles.map((s) => s.itemId))).map((i) => [i.Id, i]));

  for (sel of content) {
    const weight = sel.weight ?? 50;
    switch (sel.type) {
      case 'Series':
        add(`show:${sel.itemId}`, sel.name, 'show', weight, (await jf.descendants(sel.itemId)).map(toEngineItem));
        break;
      case 'Season': {
        const key = `show:${sel.seriesId ?? sel.itemId}`;
        add(key, sel.seriesName ?? sel.name, 'show', weight, (await jf.descendants(sel.itemId)).map(toEngineItem));
        break;
      }
      case 'Episode': {
        const i = singleItems.get(sel.itemId);
        if (i) add(`show:${sel.seriesId ?? i.SeriesId ?? sel.itemId}`, sel.seriesName ?? i.SeriesName ?? sel.name, 'show', weight, [toEngineItem(i)]);
        break;
      }
      case 'Movie': {
        const i = singleItems.get(sel.itemId);
        if (i) add(`movie:${sel.itemId}`, sel.name, 'movie', weight, [toEngineItem(i)]);
        break;
      }
      case 'Audio':
      case 'MusicVideo':
      case 'Video': {
        const i = singleItems.get(sel.itemId);
        if (i) add(`item:${sel.itemId}`, sel.name, 'single', weight, [toEngineItem(i)]);
        break;
      }
      case 'Playlist':
        add(`pl:${sel.itemId}`, sel.name, 'playlist', weight, (await jf.playlistItems(sel.itemId)).map(toEngineItem));
        break;
      case 'BoxSet':
        add(`col:${sel.itemId}`, sel.name, 'collection', weight, await collectionItems(jf, sel.itemId));
        break;
      default:
        // Libraries, MusicAlbum, Folder and similar containers.
        add(`col:${sel.itemId}`, sel.name, 'collection', weight, (await jf.descendants(sel.itemId)).map(toEngineItem));
    }
  }

  const out: Group[] = [];
  for (const g of groups.values()) {
    let items = g.items.filter((i) => i.runtimeMs > 0);
    if (!includeSpecials) items = items.filter((i) => !(i.type === 'Episode' && i.season === 0));
    if (g.kind === 'show') items.sort(byEpisode);
    if (items.length) out.push({ ...g, items });
  }
  return out;
}

/** Fills in where each film's chapters start, for ad breaks during films. */
export async function loadChapters(jf: Jellyfin, groups: Group[]) {
  const films = groups.flatMap((g) => g.items).filter((i) => i.type === 'Movie');
  const ids = [...new Set(films.map((f) => f.id))];
  const chapters = new Map((await jf.byIds(ids, 'Chapters')).map((i) => [i.Id, (i.Chapters ?? []).map((c) => ticksToMs(c.StartPositionTicks))]));
  for (const f of films) f.chapters = chapters.get(f.id);
}

export interface Ad extends EngineItem {
  tags: string[];
}

export async function loadAds(jf: Jellyfin, adsLibraryId: string | null): Promise<Ad[]> {
  if (!adsLibraryId) return [];
  const items = await jf.descendants(adsLibraryId, { fields: 'Tags' });
  return items.map((i) => ({ ...toEngineItem(i), tags: i.Tags ?? [] })).filter((a) => a.runtimeMs > 0);
}

/** Ads carrying any of the channel's categories (Jellyfin tags), case-insensitive. */
export function adsFor(ads: Ad[], categories: string[]): EngineItem[] {
  const want = new Set(categories.map((c) => c.toLowerCase()));
  return ads.filter((a) => a.tags.some((t) => want.has(t.toLowerCase())));
}
