import { useEffect, useState } from 'react';
import type { ContentSelection, LibraryItem } from '@skiibox/shared';
import { api } from '../api';

const LABEL: Record<string, string> = { BoxSet: 'Collection', MusicAlbum: 'Album', Audio: 'Track', MusicVideo: 'Music video' };
const label = (type: string) => LABEL[type] ?? type;

function describe(i: LibraryItem) {
  if (i.type === 'Episode' && i.season != null && i.episode != null) return `S${i.season}E${i.episode} · ${i.name}`;
  return i.name;
}

interface Props {
  value: ContentSelection[];
  onChange: (v: ContentSelection[]) => void;
}

/** Library checklist: libraries expand to shows, shows to seasons, seasons to episodes. */
export function ContentPicker({ value, onChange }: Props) {
  const [views, setViews] = useState<LibraryItem[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<LibraryItem[]>('GET', '/api/library/views').then(setViews).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!query.trim()) return setResults(null);
    const t = setTimeout(() => {
      api<LibraryItem[]>('GET', `/api/library/items?search=${encodeURIComponent(query.trim())}`)
        .then(setResults)
        .catch((e) => setError(e.message));
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const selected = new Set(value.map((v) => v.itemId));
  const toggle = (i: LibraryItem, parent?: LibraryItem) => {
    if (selected.has(i.id)) return onChange(value.filter((v) => v.itemId !== i.id));
    const seriesId = i.seriesId ?? (i.type === 'Season' ? parent?.id : undefined);
    const seriesName = i.seriesName ?? (i.type === 'Season' ? parent?.name : undefined);
    onChange([
      ...value,
      { itemId: i.id, type: i.type, name: describe(i), weight: 50, ...(seriesId ? { seriesId } : {}), ...(seriesName ? { seriesName } : {}) },
    ]);
  };
  const ctx = { selected, toggle };

  return (
    <div className="cols">
      <div className="panel">
        <input placeholder="Search the library" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: '100%', marginBottom: '0.75rem' }} />
        {error && <p className="error">{error}</p>}
        <div className="tree">
          {results ? (
            <ul>
              {results.length === 0 && <li className="muted">No matches</li>}
              {results.map((r) => (
                <Node key={r.id} item={r} ctx={ctx} inherited={!!r.seriesId && selected.has(r.seriesId)} showSeries />
              ))}
            </ul>
          ) : (
            <ul>
              {views.map((v) => (
                <Node key={v.id} item={v} ctx={ctx} inherited={false} selectable={false} />
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="panel">
        <strong>Selected ({value.length})</strong>
        {value.length === 0 && <p className="muted">Tick shows, seasons, episodes, movies, collections or playlists.</p>}
        <table>
          <tbody>
            {value.map((v) => (
              <tr key={v.itemId}>
                <td>
                  {v.seriesName && v.type !== 'Series' ? `${v.seriesName} · ` : ''}
                  {v.name}
                  <div className="muted" style={{ fontSize: '0.8rem' }}>
                    {label(v.type)}
                  </div>
                </td>
                <td style={{ width: '7rem' }}>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    title="Weight (1–100)"
                    value={v.weight}
                    onChange={(e) =>
                      onChange(value.map((x) => (x.itemId === v.itemId ? { ...x, weight: Math.min(100, Math.max(1, Number(e.target.value) || 1)) } : x)))
                    }
                    style={{ width: '5rem' }}
                  />
                </td>
                <td style={{ width: '2rem' }}>
                  <button className="link" onClick={() => onChange(value.filter((x) => x.itemId !== v.itemId))}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface Ctx {
  selected: Set<string>;
  toggle: (i: LibraryItem, parent?: LibraryItem) => void;
}

function Node(props: { item: LibraryItem; parent?: LibraryItem; ctx: Ctx; inherited: boolean; selectable?: boolean; showSeries?: boolean }) {
  const { item, parent, ctx, inherited, selectable = true, showSeries } = props;
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<LibraryItem[] | null>(null);
  const checked = inherited || ctx.selected.has(item.id);

  const expand = async () => {
    if (!open && !children) setChildren(await api<LibraryItem[]>('GET', `/api/library/items?parentId=${item.id}`));
    setOpen(!open);
  };

  return (
    <li>
      <span className="toggle" onClick={item.hasChildren ? expand : undefined}>
        {item.hasChildren ? (open ? '▾' : '▸') : ''}
      </span>
      {selectable ? (
        <label className="inline" style={{ display: 'inline-flex', gap: '0.4rem' }}>
          <input type="checkbox" checked={checked} disabled={inherited} onChange={() => ctx.toggle(item, parent)} />
          {showSeries && item.seriesName ? `${item.seriesName} · ` : ''}
          {describe(item)} <span className="muted">{label(item.type)}</span>
        </label>
      ) : (
        <strong onClick={expand} style={{ cursor: 'pointer' }}>
          {item.name}
        </strong>
      )}
      {open && children && (
        <ul>
          {children.length === 0 && <li className="muted">Empty</li>}
          {children.map((c) => (
            <Node key={c.id} item={c} parent={item} ctx={ctx} inherited={checked && selectable} />
          ))}
        </ul>
      )}
    </li>
  );
}
