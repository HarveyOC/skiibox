import { Fragment, useEffect, useRef, useState } from 'react';
import type { ContentSelection, LibraryItem } from '@skiibox/shared';
import { api } from '../api';
import { hhmm, toMin } from '../time';
import { NumberInput } from './NumberInput';

const LABEL: Record<string, string> = {
  BoxSet: 'Collection',
  MusicAlbum: 'Album',
  Audio: 'Track',
  MusicVideo: 'Music video',
  CollectionFolder: 'Library',
};
const label = (type: string) => LABEL[type] ?? type;

function describe(i: LibraryItem) {
  if (i.type === 'Episode' && i.season != null && i.episode != null) return `S${i.season}E${i.episode} · ${i.name}`;
  return i.name;
}

interface Props {
  value: ContentSelection[];
  onChange: (v: ContentSelection[]) => void;
  /** Show weights plus per-item hours and seasonal dates. */
  options?: boolean;
}

/** Library checklist: libraries expand to shows, shows to seasons, seasons to episodes. */
export function ContentPicker({ value, onChange, options = false }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const patch = (id: string, p: Partial<ContentSelection>) => onChange(value.map((x) => (x.itemId === id ? { ...x, ...p } : x)));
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

  // A ticked collection shows as ticked while anything it added is still selected.
  const selected = new Set(value.flatMap((v) => [v.itemId, ...(v.collectionIds ?? [])]));
  const [pending, setPending] = useState<string | null>(null);
  // Reading a collection takes a moment, so apply it to whatever is selected by then.
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  /** Ticking a collection adds everything in it; unticking removes it all, except what another ticked collection added. */
  const toggleCollection = async (id: string) => {
    const adding = !selected.has(id);
    setPending(id);
    setError('');
    try {
      const members = await api<ContentSelection[]>('GET', `/api/library/collections/${id}/content`);
      if (adding && !members.length) return setError('That collection is empty.');
      const { value, onChange } = latest.current;
      const inIt = new Set(members.map((m) => m.itemId));
      if (adding) {
        const had = new Set(value.map((v) => v.itemId));
        onChange([
          ...value.map((v) => (inIt.has(v.itemId) ? { ...v, collectionIds: [...(v.collectionIds ?? []), id] } : v)),
          ...members.filter((m) => !had.has(m.itemId)),
        ]);
      } else
        onChange(
          value.flatMap((v) => {
            if (v.itemId !== id && !inIt.has(v.itemId) && !v.collectionIds?.includes(id)) return [v];
            const others = v.collectionIds?.filter((c) => c !== id) ?? [];
            return others.length ? [{ ...v, collectionIds: others }] : [];
          }),
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  };

  const toggle = (i: LibraryItem, parent?: LibraryItem) => {
    if (i.type === 'BoxSet') return void toggleCollection(i.id);
    if (selected.has(i.id)) return onChange(value.filter((v) => v.itemId !== i.id));
    const seriesId = i.seriesId ?? (i.type === 'Season' ? parent?.id : undefined);
    const seriesName = i.seriesName ?? (i.type === 'Season' ? parent?.name : undefined);
    onChange([
      ...value,
      { itemId: i.id, type: i.type, name: describe(i), weight: 50, ...(seriesId ? { seriesId } : {}), ...(seriesName ? { seriesName } : {}) },
    ]);
  };
  const ctx = { selected, toggle, pending };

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
                <Node key={v.id} item={v} ctx={ctx} inherited={false} />
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="panel">
        <strong>Selected ({value.length})</strong>
        {value.length === 0 && <p className="muted">Tick shows, seasons, episodes, movies, collections or playlists.</p>}
        <div className="selected-list">
          <table>
            <tbody>
              {value.map((v) => (
                <Fragment key={v.itemId}>
                  <tr>
                    <td>
                      {v.seriesName && v.type !== 'Series' ? `${v.seriesName} · ` : ''}
                      {v.name}
                      <div className="muted" style={{ fontSize: '0.8rem' }}>
                        {label(v.type)}
                        {v.hours ? ` · ${hhmm(v.hours.start)}–${hhmm(v.hours.end)}` : ''}
                        {v.seasonal ? ` · seasonal ${v.seasonal.from} to ${v.seasonal.to}` : ''}
                      </div>
                    </td>
                    {options && (
                      <td style={{ width: '7rem' }}>
                        <div className="muted" style={{ fontSize: '0.75rem' }}>
                          Weight
                        </div>
                        <NumberInput
                          min={1}
                          max={100}
                          title="How often this is picked compared with the others (1–100). Round robin ignores it."
                          value={v.weight}
                          onChange={(w) => patch(v.itemId, { weight: w })}
                          style={{ width: '5rem' }}
                        />
                      </td>
                    )}
                    {options && (
                      <td style={{ width: '2rem' }}>
                        <button className="link" title="Hours and seasons" onClick={() => setOpen(open === v.itemId ? null : v.itemId)}>
                          ⚙
                        </button>
                      </td>
                    )}
                    <td style={{ width: '2rem' }}>
                      <button className="link" onClick={() => onChange(value.filter((x) => x.itemId !== v.itemId))}>
                        ✕
                      </button>
                    </td>
                  </tr>
                  {options && open === v.itemId && (
                    <tr>
                      <td colSpan={4}>
                        <ItemOptions value={v} onChange={(p) => patch(v.itemId, p)} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** Restrict hours and seasonal dates for one selection. */
function ItemOptions({ value, onChange }: { value: ContentSelection; onChange: (p: Partial<ContentSelection>) => void }) {
  const h = value.hours;
  const sz = value.seasonal;
  return (
    <div className="row" style={{ gap: '1.5rem' }}>
      <label className="inline">
        <input
          type="checkbox"
          checked={!!h}
          onChange={(e) => onChange({ hours: e.target.checked ? { start: 18 * 60, end: 22 * 60 } : undefined })}
        />{' '}
        Only between
      </label>
      {h && (
        <span className="row" style={{ gap: '0.4rem' }}>
          <input type="time" value={hhmm(h.start)} onChange={(e) => onChange({ hours: { ...h, start: toMin(e.target.value) } })} />
          and
          <input type="time" value={hhmm(h.end)} onChange={(e) => onChange({ hours: { ...h, end: toMin(e.target.value) } })} />
        </span>
      )}
      <label className="inline">
        <input
          type="checkbox"
          checked={!!sz}
          onChange={(e) => onChange({ seasonal: e.target.checked ? { from: '12-01', to: '12-31' } : undefined })}
        />{' '}
        Seasonal
      </label>
      {sz && (
        <span className="row" style={{ gap: '0.4rem' }}>
          <MonthDay value={sz.from} onChange={(from) => onChange({ seasonal: { ...sz, from } })} />
          to
          <MonthDay value={sz.to} onChange={(to) => onChange({ seasonal: { ...sz, to } })} />
        </span>
      )}
    </div>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "MM-DD" as a day and month picker. */
function MonthDay({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [m, d] = value.split('-').map(Number);
  const set = (mm: number, dd: number) => onChange(`${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`);
  return (
    <span>
      <select value={d} onChange={(e) => set(m, Number(e.target.value))}>
        {Array.from({ length: 31 }, (_, i) => (
          <option key={i} value={i + 1}>
            {i + 1}
          </option>
        ))}
      </select>{' '}
      <select value={m} onChange={(e) => set(Number(e.target.value), d)}>
        {MONTHS.map((name, i) => (
          <option key={name} value={i + 1}>
            {name}
          </option>
        ))}
      </select>
    </span>
  );
}

interface Ctx {
  selected: Set<string>;
  /** The collection being read. */
  pending: string | null;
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
          <input type="checkbox" checked={checked} disabled={inherited || (item.type === 'BoxSet' && !!ctx.pending)} onChange={() => ctx.toggle(item, parent)} />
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
            <Node key={c.id} item={c} parent={item} ctx={ctx} inherited={checked && selectable && (inherited || item.type !== 'BoxSet')} />
          ))}
        </ul>
      )}
    </li>
  );
}
