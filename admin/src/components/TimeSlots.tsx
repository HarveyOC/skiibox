import type { TimeSlot } from '@skiibox/shared';
import { DAYS, HALF_HOURS, hhmm, toMin, uid, WEEK } from '../time';
import { ContentPicker } from './ContentPicker';

/** Fixed "must-see" slots on chosen days. */
export function TimeSlots({ value, onChange }: { value: TimeSlot[]; onChange: (v: TimeSlot[]) => void }) {
  const patch = (id: string, p: Partial<TimeSlot>) => onChange(value.map((s) => (s.id === id ? { ...s, ...p } : s)));
  return (
    <>
      {value.map((s) => (
        <details key={s.id} className="panel" style={{ marginBottom: '0.75rem' }} open={s.content.length === 0}>
          <summary>
            <strong>{hhmm(s.time)}</strong> {WEEK.filter((d) => s.days.includes(d)).map((d) => DAYS[d]).join(', ') || 'No days'} ·{' '}
            {s.content.map((c) => c.name).join(', ') || 'No content yet'}
          </summary>
          <div className="grid" style={{ margin: '0.75rem 0' }}>
            <label>
              Starts at
              <select value={s.time} onChange={(e) => patch(s.id, { time: Number(e.target.value) })}>
                {HALF_HOURS.map((m) => (
                  <option key={m} value={m}>
                    {hhmm(m)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Start
              <select value={s.start} onChange={(e) => patch(s.id, { start: e.target.value as TimeSlot['start'] })}>
                <option value="gentle">Gentle (wait for the current programme)</option>
                <option value="hard">Hard (cut the current programme)</option>
              </select>
            </label>
            <label>
              Ends
              <select
                value={s.end === 'natural' ? 'natural' : 'time'}
                onChange={(e) => patch(s.id, { end: e.target.value === 'natural' ? 'natural' : (s.time + 60) % 1440 })}
              >
                <option value="natural">After one programme</option>
                <option value="time">At a set time</option>
              </select>
            </label>
            {s.end !== 'natural' && (
              <label>
                End time
                <input type="time" step={900} value={hhmm(s.end)} onChange={(e) => patch(s.id, { end: toMin(e.target.value) })} />
              </label>
            )}
          </div>
          <div className="row" style={{ marginBottom: '0.75rem' }}>
            {WEEK.map((d) => (
              <label key={d} className="inline">
                <input
                  type="checkbox"
                  checked={s.days.includes(d)}
                  onChange={(e) => patch(s.id, { days: e.target.checked ? [...s.days, d] : s.days.filter((x) => x !== d) })}
                />{' '}
                {DAYS[d]}
              </label>
            ))}
          </div>
          <ContentPicker value={s.content} onChange={(content) => patch(s.id, { content })} />
          <button className="danger" style={{ marginTop: '0.75rem' }} onClick={() => onChange(value.filter((x) => x.id !== s.id))}>
            Remove slot
          </button>
        </details>
      ))}
      <button
        className="secondary"
        onClick={() => onChange([...value, { id: uid(), days: [1, 2, 3, 4, 5], time: 19 * 60, content: [], end: 'natural', start: 'gentle' }])}
      >
        Add time slot
      </button>
      <p className="muted" style={{ fontSize: '0.85rem' }}>
        A show plays its episodes in order. Movies and collections play at random.
      </p>
    </>
  );
}
