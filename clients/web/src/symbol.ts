// The classic theme's pause, rewind and fast forward symbol: a blue disc with green ring segments,
// and how many minutes behind or ahead of the schedule this viewer is on a label below.

export type SymbolState = 'pause' | 'play' | 'rewind' | 'forward';

const SEGMENTS = 8;
const GAP = 5;

/** One ring segment, clockwise from the top. */
function segment(i: number) {
  const point = (r: number, deg: number) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return `${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`;
  };
  const from = (i * 360) / SEGMENTS + GAP / 2;
  const to = ((i + 1) * 360) / SEGMENTS - GAP / 2;
  return `<path d="M${point(48, from)}A48 48 0 0 1 ${point(48, to)}L${point(39.5, to)}A39.5 39.5 0 0 0 ${point(39.5, from)}Z"/>`;
}

function face(state: SymbolState, speed: number) {
  if (state === 'pause') return '<g class="sym-shape"><rect x="34" y="27" width="12" height="46" rx="2"/><rect x="54" y="27" width="12" height="46" rx="2"/></g>';
  if (state === 'play') return '<g class="sym-shape"><path d="M38 28L72 50L38 72Z"/></g>';
  return `<text x="50" y="60" text-anchor="middle">x${speed}</text>`;
}

/** Moving shows part of the ring, which turns in the direction of travel. */
export function symbolSvg(state: SymbolState, speed: number) {
  const moving = state === 'rewind' || state === 'forward';
  const ring = Array.from({ length: moving ? 3 : SEGMENTS }, (_, i) => segment(i)).join('');
  return `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="42"/><g class="sym-ring ${state}">${ring}</g>${face(state, speed)}</svg>`;
}

/** "- 3 mins" behind the schedule, "+ 3 mins" ahead of it, or "Live". */
export function minutes(behindMs: number) {
  if (Math.abs(behindMs) < 5000) return 'Live';
  const n = Math.max(1, Math.round(Math.abs(behindMs) / 60_000));
  return `${behindMs > 0 ? '-' : '+'} ${n} ${n === 1 ? 'min' : 'mins'}`;
}
