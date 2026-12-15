import { useRef, useState } from 'react';
import type { ScheduleBlock } from '@skiibox/shared';
import { DAYS, DAY_NAMES, hhmm, toMin, uid, WEEK } from '../time';
import { ContentPicker } from './ContentPicker';

const SNAP = 15;
const HEIGHT = 576; // px for 24 hours
const snap = (m: number) => Math.round(m / SNAP) * SNAP;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Drag = { id: string; mode: 'move' | 'resize'; dx: number; startMin: number; grabMin: number; startDay: number };

/** Weekly grid of offline and content-swap blocks. Drag to move, drag the bottom edge to resize. */
export function WeekGrid({ value, onChange }: { value: ScheduleBlock[]; onChange: (v: ScheduleBlock[]) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const sel = value.find((b) => b.id === selected) ?? null;
  const patch = (id: string, p: Partial<ScheduleBlock>) => onChange(value.map((b) => (b.id === id ? { ...b, ...p } : b)));

  /** Grid column (as a weekday) and minute under the pointer. */
  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const col = clamp(Math.floor(((e.clientX - r.left) / r.width) * 7), 0, 6);
    const min = clamp(((e.clientY - r.top) / r.height) * 1440, 0, 1440);
    return { day: WEEK[col], col, min };
  };

  const down = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    const blockEl = target.closest<HTMLElement>('[data-block]');
    const p = at(e);
    ref.current!.setPointerCapture(e.pointerId);
    if (blockEl) {
      const b = value.find((x) => x.id === blockEl.dataset.block)!;
      setSelected(b.id);
      setDrag({ id: b.id, mode: target.dataset.handle ? 'resize' : 'move', dx: 0, startMin: b.start, grabMin: p.min, startDay: b.day });
      return;
    }
    const b: ScheduleBlock = { id: uid(), kind: 'offline', day: p.day, start: clamp(snap(p.min - 30), 0, 1440 - 60), duration: 60, content: [] };
    onChange([...value, b]);
    setSelected(b.id);
  };

  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = at(e);
    const b = value.find((x) => x.id === drag.id);
    if (!b) return;
    if (drag.mode === 'resize') patch(b.id, { duration: clamp(snap(p.min - b.start), SNAP, 1440) });
    else patch(b.id, { day: p.day, start: clamp(snap(drag.startMin + p.min - drag.grabMin), 0, 1440 - SNAP) });
  };

  const px = (m: number) => (m / 1440) * HEIGHT;

  return (
    <>
      <div className="week">
        <div className="week-head">
          {WEEK.map((d) => (
            <div key={d}>{DAYS[d]}</div>
          ))}
        </div>
        <div className="week-body" style={{ height: HEIGHT }}>
          <div className="week-hours">
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} style={{ top: px(h * 60) }}>
                {String(h).padStart(2, '0')}
              </div>
            ))}
          </div>
          <div ref={ref} className="week-cols" onPointerDown={down} onPointerMove={move} onPointerUp={() => setDrag(null)}>
            {WEEK.map((d) => (
              <div key={d} className="week-col" />
            ))}
            {value.flatMap((b) => {
              const col = WEEK.indexOf(b.day);
              const parts = [{ col, top: b.start, len: Math.min(b.duration, 1440 - b.start), head: true }];
              // Blocks past midnight carry on in the next day's column.
              if (b.start + b.duration > 1440) parts.push({ col: (col + 1) % 7, top: 0, len: b.start + b.duration - 1440, head: false });
              return parts.map((p, i) => (
                <div
                  key={`${b.id}-${i}`}
                  data-block={b.id}
                  className={`week-block ${b.kind} ${b.id === selected ? 'selected' : ''}`}
                  style={{ left: `calc(${(p.col / 7) * 100}% + 2px)`, width: `calc(${100 / 7}% - 4px)`, top: px(p.top), height: px(p.len) }}
                >
                  {p.head && (
                    <span>
                      {b.kind === 'offline' ? 'Off air' : b.content.map((c) => c.name).join(', ') || 'Swap'} {hhmm(b.start)}–{hhmm((b.start + b.duration) % 1440)}
                    </span>
                  )}
                  {(i === parts.length - 1) && <div className="week-handle" data-handle="1" />}
                </div>
              ));
            })}
          </div>
        </div>
      </div>
      <p className="muted" style={{ fontSize: '0.85rem' }}>
        Click an empty space to add a block. Drag to move it, or drag its bottom edge to resize.
      </p>

      {sel && (
        <div className="panel" style={{ marginTop: '0.75rem' }}>
          <div className="grid">
            <label>
              Block
              <select value={sel.kind} onChange={(e) => patch(sel.id, { kind: e.target.value as ScheduleBlock['kind'] })}>
                <option value="offline">Off air</option>
                <option value="swap">Content swap</option>
              </select>
            </label>
            <label>
              Day
              <select value={sel.day} onChange={(e) => patch(sel.id, { day: Number(e.target.value) })}>
                {WEEK.map((d) => (
                  <option key={d} value={d}>
                    {DAY_NAMES[d]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              From
              <input type="time" step={900} value={hhmm(sel.start)} onChange={(e) => patch(sel.id, { start: snap(toMin(e.target.value)) })} />
            </label>
            <label>
              Until
              <input
                type="time"
                step={900}
                value={hhmm((sel.start + sel.duration) % 1440)}
                onChange={(e) => {
                  let d = snap(toMin(e.target.value)) - sel.start;
                  if (d <= 0) d += 1440;
                  patch(sel.id, { duration: d });
                }}
              />
            </label>
          </div>
          {sel.kind === 'swap' && (
            <>
              <p className="muted" style={{ fontSize: '0.85rem' }}>
                During this block the channel plays this content instead. Programmes finish before the block starts and ends.
              </p>
              <ContentPicker value={sel.content} onChange={(content) => patch(sel.id, { content })} />
            </>
          )}
          <button
            className="danger"
            style={{ marginTop: '0.75rem' }}
            onClick={() => {
              onChange(value.filter((b) => b.id !== sel.id));
              setSelected(null);
            }}
          >
            Remove block
          </button>
        </div>
      )}
    </>
  );
}
