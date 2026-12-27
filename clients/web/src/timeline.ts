// Pause, rewind and fast forward: a bar showing where this viewer is in the schedule.
// Presses move a marker, and playback jumps there once the presses stop. DOM-only, shared by the TV and web players.
import type { ScheduleItem } from '@skiibox/shared';
import { label, type ChannelPlayer } from './player';
import { minutes, symbolSvg, type SymbolState } from './symbol';
import { icon, type IconName } from './tv/icons';

const HOUR = 60 * 60 * 1000;
const COMMIT_MS = 800;
const HIDE_MS = 5000;

/** How far each press moves, and the speed the classic theme shows for it. Holding or repeating moves up a step. */
const STEPS = [
  { upTo: 5, seconds: 10, speed: 2 },
  { upTo: 15, seconds: 30, speed: 6 },
  { upTo: 40, seconds: 60, speed: 12 },
  { upTo: Infinity, seconds: 120, speed: 30 },
];
const stepFor = (presses: number) => STEPS.find((s) => presses <= s.upTo)!;

const ICONS: Record<SymbolState, IconName> = { pause: 'pauseSolid', play: 'playSolid', rewind: 'rewindSolid', forward: 'forwardSolid' };

/**
 * Where a move to `target` really lands. Off-air time and anything this viewer skips are jumped over in the
 * direction of travel, and the result stays inside the known schedule.
 */
export function landing(items: ScheduleItem[], target: number, dir: -1 | 1, skipped: (i: ScheduleItem) => boolean): number {
  if (!items.length) return target;
  const last = items[items.length - 1];
  const t = Math.max(items[0].start, Math.min(last.end - 10_000, target));
  let i = items.findIndex((x) => t < x.end);
  if (t >= items[i].start && !skipped(items[i])) return t;
  // In a gap going back, the item before the gap is the first candidate.
  if (dir < 0 && t < items[i].start) i--;
  while (items[i] && skipped(items[i])) i += dir;
  const to = items[i];
  // Nothing to watch that way: stay at the nearest thing the other way.
  if (!to) return landing(items, target, dir < 0 ? 1 : -1, (x) => skipped(x) && items.some((y) => !skipped(y)));
  return dir > 0 ? to.start : Math.max(to.start, to.end - 10_000);
}

export class Timeline {
  readonly el = document.createElement('div');
  private items: ScheduleItem[] = [];
  private target: number | null = null;
  private dir: -1 | 1 = 1;
  private presses = 0;
  private commitTimer = 0;
  private hideAt = 0;
  /** The classic symbol on screen, so it's only redrawn when it changes. */
  private drawn = '';
  private tick = 0;
  private gen = 0;

  constructor(
    private player: ChannelPlayer,
    private api: <T>(path: string) => Promise<T>,
  ) {
    this.el.className = 'timeline';
    this.el.hidden = true;
  }

  get visible() {
    return !this.el.hidden && !this.pinned;
  }

  private get classic() {
    return document.body.classList.contains('theme-classic');
  }

  /** The classic symbol is also the pause icon, so it stays up while paused. */
  private get pinned() {
    return this.classic && this.player.paused && this.player.prefs.pauseIcon;
  }

  /** Pause, or play. Playing with a move in progress goes there straight away. */
  setPaused(paused: boolean) {
    if (!this.player.ready) return;
    if (paused) {
      this.cancel();
      this.player.pause();
    } else if (this.target !== null) this.commit();
    else this.player.resume();
    this.show();
  }

  toggle() {
    this.setPaused(this.target === null && !this.player.paused);
  }

  /** One press (or key repeat) of rewind or fast forward. */
  move(dir: -1 | 1) {
    if (!this.player.ready) return;
    if (dir !== this.dir) this.presses = 0;
    this.dir = dir;
    this.presses++;
    const from = this.target ?? this.player.position;
    this.target = this.land(from + dir * stepFor(this.presses).seconds * 1000);
    clearTimeout(this.commitTimer);
    this.commitTimer = window.setTimeout(() => this.commit(), COMMIT_MS);
    this.show();
  }

  /** Clears it away, except for the classic pause symbol. */
  hide() {
    if (this.pinned) this.cancel();
    else this.close();
  }

  /** Clears it away whatever it's showing, for when the channel changes or stops. */
  close() {
    this.cancel();
    this.gen++;
    clearInterval(this.tick);
    this.items = [];
    this.drawn = '';
    this.el.hidden = true;
  }

  private land(t: number) {
    const cur = this.player.currentItem;
    const known = this.items.length ? this.items : cur ? [cur] : [];
    return landing(known, t, this.dir, (i) => i.kind === 'offline' || this.player.prefs.skip.includes(i.kind));
  }

  private cancel() {
    clearTimeout(this.commitTimer);
    this.target = null;
    this.presses = 0;
  }

  private commit() {
    const t = this.target;
    this.cancel();
    if (t !== null) this.player.seek(t);
    this.show();
  }

  private show() {
    if (this.el.hidden) {
      this.el.hidden = false;
      this.tick = window.setInterval(() => (Date.now() < this.hideAt || this.pinned ? this.render() : this.close()), 500);
      void this.load();
    }
    this.hideAt = Date.now() + HIDE_MS;
    this.render();
  }

  private async load() {
    const gen = ++this.gen;
    const ch = this.player.current;
    if (!ch) return;
    const at = Math.round(this.player.position);
    const items = await this.api<ScheduleItem[]>(`/api/channels/${ch.id}/schedule?from=${at - 6 * HOUR}&to=${at + 12 * HOUR}`).catch(() => []);
    if (gen !== this.gen) return;
    this.items = items;
    this.render();
  }

  private render() {
    const at = this.target ?? this.player.position;
    const behind = this.player.liveTime - at;
    const state: SymbolState = this.target !== null ? (this.dir < 0 ? 'rewind' : 'forward') : this.player.paused ? 'pause' : 'play';
    if (this.classic) return this.renderSymbol(state, behind);
    this.drawn = '';
    const cur = this.player.currentItem;
    const inside = (i: ScheduleItem) => i.start <= at && at < i.end;
    const item = this.items.find(inside) ?? (cur && inside(cur) ? cur : null);
    const title = !item || item.kind === 'offline' ? 'Off air' : item.kind === 'programme' ? label(item) : 'Break';
    // A film split by ad breaks shows the place in the whole film.
    const length = item ? (item.part?.runtimeMs ?? item.end - item.start) : 0;
    const done = item ? at - item.start + (item.part?.offsetMs ?? 0) : 0;
    const bar = part('div', 'tl-bar');
    const fill = document.createElement('i');
    fill.style.width = `${length ? (done / length) * 100 : 0}%`;
    bar.append(fill);
    const top = part('div', 'tl-top');
    top.append(icon(ICONS[state], 'tl-state'), part('span', 'tl-title', title), part('span', 'tl-live', offset(behind)));
    const row = part('div', 'tl-row');
    row.append(part('span', '', time(done)), bar, part('span', '', time(length)));
    this.el.replaceChildren(top, row);
  }

  /** Classic theme: the satellite box's symbol, with no bar. */
  private renderSymbol(state: SymbolState, behind: number) {
    const { speed } = stepFor(this.presses);
    if (this.drawn !== state) {
      this.drawn = state;
      const disc = part('div', 'sym-disc');
      disc.innerHTML = symbolSvg(state, speed);
      this.el.replaceChildren(disc, part('div', 'sym-label'));
    }
    // Changed in place, so the ring keeps turning smoothly.
    const text = this.el.querySelector('text');
    if (text) text.textContent = `x${speed}`;
    this.el.lastElementChild!.textContent = minutes(behind);
  }
}

function part(name: string, className: string, text = '') {
  const e = document.createElement(name);
  e.className = className;
  e.textContent = text;
  return e;
}

function time(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${h ? two(Math.floor(s / 60) % 60) : Math.floor(s / 60)}:${two(s % 60)}`;
}

/** How far from the shared schedule: "Live", "5:10 behind" or "12:00 ahead". */
function offset(behind: number) {
  if (Math.abs(behind) < 5000) return 'Live';
  return `${time(Math.abs(behind))} ${behind > 0 ? 'behind' : 'ahead'}`;
}
