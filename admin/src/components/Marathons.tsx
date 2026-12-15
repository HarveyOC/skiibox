import { useEffect, useState } from 'react';
import type { Marathon, Repeat } from '@skiibox/shared';
import { api } from '../api';
import { DAY_NAMES, hhmm, toMin, uid, WEEK } from '../time';
import { ContentPicker } from './ContentPicker';
import { NumberInput } from './NumberInput';

const NTH = ['First', 'Second', 'Third', 'Fourth', 'Last'];

function describeRepeat(r: Repeat) {
  const wd = DAY_NAMES[r.weekday ?? 0];
  switch (r.every) {
    case 'day':
      return 'Daily';
    case 'week':
      return `Every ${wd}`;
    case 'fortnight':
      return `Every other ${wd}`;
    case 'month':
      return r.monthMode === 'weekday' ? `${NTH[(r.nth ?? 1) - 1]} ${wd} of the month` : `Monthly on day ${r.day ?? 1}`;
  }
}

/** The next date (YYYY-MM-DD) that falls on a weekday, as a fortnight's starting week. */
function nextWeekday(weekday: number) {
  const d = new Date();
  d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Scheduled marathons of one show. */
export function Marathons({ value, onChange }: { value: Marathon[]; onChange: (v: Marathon[]) => void }) {
  const patch = (id: string, p: Partial<Marathon>) => onChange(value.map((m) => (m.id === id ? { ...m, ...p } : m)));
  return (
    <>
      {value.map((m) => (
        <details key={m.id} className="panel" style={{ marginBottom: '0.75rem' }} open={m.content.length === 0}>
          <summary>
            <strong>{hhmm(m.time)}</strong> {describeRepeat(m.repeat)} · {m.content[0]?.seriesName ?? m.content[0]?.name ?? 'No show yet'} ·{' '}
            {m.length.value} {m.length.kind === 'episodes' ? 'episodes' : 'minutes'}
          </summary>
          <MarathonForm m={m} patch={(p) => patch(m.id, p)} />
          <button className="danger" style={{ marginTop: '0.75rem' }} onClick={() => onChange(value.filter((x) => x.id !== m.id))}>
            Remove marathon
          </button>
        </details>
      ))}
      <button
        className="secondary"
        onClick={() =>
          onChange([
            ...value,
            { id: uid(), content: [], time: 14 * 60, repeat: { every: 'week', weekday: 6 }, length: { kind: 'episodes', value: 4 }, startFrom: 'last' },
          ])
        }
      >
        Add marathon
      </button>
    </>
  );
}

function MarathonForm({ m, patch }: { m: Marathon; patch: (p: Partial<Marathon>) => void }) {
  const r = m.repeat;
  const setRepeat = (p: Partial<Repeat>) => {
    const next = { ...r, ...p };
    if (next.every === 'fortnight' && !next.anchor) next.anchor = nextWeekday(next.weekday ?? 6);
    patch({ repeat: next });
  };
  const show = m.content[0];
  const [episodes, setEpisodes] = useState<{ id: string; name: string; season?: number; episode?: number }[]>([]);
  useEffect(() => {
    if (m.startFrom !== 'episode' || !show) return;
    api<typeof episodes>('GET', `/api/library/episodes?parentId=${show.seriesId ?? show.itemId}`).then(setEpisodes).catch(() => setEpisodes([]));
  }, [m.startFrom, show?.itemId]);

  return (
    <>
      <div className="grid" style={{ margin: '0.75rem 0' }}>
        <label>
          Starts at
          <input type="time" step={900} value={hhmm(m.time)} onChange={(e) => patch({ time: toMin(e.target.value) })} />
        </label>
        <label>
          Repeats
          <select value={r.every} onChange={(e) => setRepeat({ every: e.target.value as Repeat['every'] })}>
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="fortnight">Fortnightly</option>
            <option value="month">Monthly</option>
          </select>
        </label>
        {r.every === 'month' && (
          <label>
            On
            <select value={r.monthMode ?? 'date'} onChange={(e) => setRepeat({ monthMode: e.target.value as Repeat['monthMode'] })}>
              <option value="date">A date (e.g. the 14th)</option>
              <option value="weekday">A weekday (e.g. first Saturday)</option>
            </select>
          </label>
        )}
        {r.every === 'month' && r.monthMode !== 'weekday' && (
          <label>
            Day of the month
            <NumberInput min={1} max={31} value={r.day ?? 1} onChange={(v) => setRepeat({ day: v })} />
          </label>
        )}
        {r.every === 'month' && r.monthMode === 'weekday' && (
          <label>
            Which
            <select value={r.nth ?? 1} onChange={(e) => setRepeat({ nth: Number(e.target.value) })}>
              {NTH.map((n, i) => (
                <option key={n} value={i + 1}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        {(r.every === 'week' || r.every === 'fortnight' || (r.every === 'month' && r.monthMode === 'weekday')) && (
          <label>
            Day
            <select value={r.weekday ?? 6} onChange={(e) => setRepeat({ weekday: Number(e.target.value), anchor: r.every === 'fortnight' ? nextWeekday(Number(e.target.value)) : undefined })}>
              {WEEK.map((d) => (
                <option key={d} value={d}>
                  {DAY_NAMES[d]}
                </option>
              ))}
            </select>
          </label>
        )}
        {r.every === 'fortnight' && (
          <label>
            First one on
            <input type="date" value={r.anchor ?? ''} onChange={(e) => setRepeat({ anchor: e.target.value })} />
          </label>
        )}
        <label>
          Length
          <span className="row" style={{ gap: '0.4rem' }}>
            <NumberInput
              min={1}
              max={m.length.kind === 'episodes' ? 1000 : 1440}
              value={m.length.value}
              onChange={(v) => patch({ length: { ...m.length, value: v } })}
              style={{ width: '6rem' }}
            />
            <select value={m.length.kind} onChange={(e) => patch({ length: { ...m.length, kind: e.target.value as Marathon['length']['kind'] } })}>
              <option value="episodes">episodes</option>
              <option value="minutes">minutes</option>
            </select>
          </span>
        </label>
        <label>
          Start from
          <select value={m.startFrom} onChange={(e) => patch({ startFrom: e.target.value as Marathon['startFrom'] })}>
            <option value="last">Where the show left off</option>
            <option value="episode">A chosen episode</option>
            <option value="random">A random episode</option>
          </select>
        </label>
        {m.startFrom === 'episode' && (
          <label>
            Episode
            <select value={m.startEpisodeId ?? ''} onChange={(e) => patch({ startEpisodeId: e.target.value })}>
              <option value="">Choose…</option>
              {episodes.map((e) => (
                <option key={e.id} value={e.id}>
                  S{e.season}E{e.episode} · {e.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <p className="muted" style={{ fontSize: '0.85rem' }}>
        Tick one show, or some of its seasons or episodes. A marathon cuts in at its start time.
      </p>
      <ContentPicker value={m.content} onChange={(content) => patch({ content })} />
    </>
  );
}
