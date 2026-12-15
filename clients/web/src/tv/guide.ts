// Programme guide: categories along the top, channels down the left, time across.
// Fetches six hours and shows two at a time.
import type { GuideChannel, ScheduleItem } from '@skiibox/shared';
import { label } from '../player';
import type { Key } from './keys';
import { clock, h, longClock } from './util';

const HALF_HOUR = 30 * 60_000;
const SPAN = 6 * 60 * 60_000; // data fetched per open
const VIEW = 4 * HALF_HOUR; // visible width
const ROWS = 6; // visible rows

const ALL = 'All Channels';
const FAVOURITES = 'Favourites';

export interface GuideOptions {
  api: <T>(path: string) => Promise<T>;
  onTune: (channelId: string) => void;
  /** Category names from Settings, in order. */
  categories: () => string[];
  favourites: () => string[];
  toggleFavourite: (channelId: string) => void;
}

export class Guide {
  readonly el = h('div', { className: 'guide' });
  private all: GuideChannel[] = [];
  private channels: GuideChannel[] = [];
  private tabs: string[] = [ALL];
  private tab = 0;
  /** Focus is on the category tabs rather than the grid. */
  private onTabs = false;
  private from = 0;
  private viewStart = 0;
  private row = 0;
  private top = 0;
  /** The time the cursor sits at; Left/Right move it between programmes. */
  private at = 0;

  constructor(private o: GuideOptions) {}

  async open(currentChannelId: string | undefined) {
    this.el.hidden = false;
    document.body.classList.add('guide-open');
    this.el.replaceChildren(h('div', { className: 'guide-msg' }, 'Loading guide…'));
    const now = Date.now();
    this.from = Math.floor(now / HALF_HOUR) * HALF_HOUR;
    try {
      this.all = await this.o.api<GuideChannel[]>(`/api/guide?from=${this.from}&to=${this.from + SPAN}`);
    } catch (ex) {
      this.el.replaceChildren(h('div', { className: 'guide-msg' }, (ex as Error).message));
      return;
    }
    this.all.sort((a, b) => a.number - b.number);
    // Opens on All Channels; only categories that have channels get a tab.
    const used = new Set(this.all.map((c) => c.category));
    this.tabs = [ALL, FAVOURITES, ...this.o.categories().filter((c) => used.has(c))];
    this.tab = 0;
    this.onTabs = false;
    this.filter();
    this.viewStart = this.from;
    this.at = now;
    this.row = Math.max(0, this.channels.findIndex((c) => c.id === currentChannelId));
    this.top = Math.max(0, Math.min(this.row - 2, this.channels.length - ROWS));
    this.render();
  }

  close() {
    this.el.hidden = true;
    document.body.classList.remove('guide-open');
  }

  get isOpen() {
    return !this.el.hidden;
  }

  private filter() {
    const name = this.tabs[this.tab];
    const favs = new Set(this.o.favourites());
    this.channels =
      name === ALL ? this.all : name === FAVOURITES ? this.all.filter((c) => favs.has(c.id)) : this.all.filter((c) => c.category === name);
    this.row = Math.min(this.row, Math.max(0, this.channels.length - 1));
    this.top = Math.max(0, Math.min(this.top, this.channels.length - ROWS));
  }

  private switchTab(d: number) {
    this.tab = (this.tab + d + this.tabs.length) % this.tabs.length;
    this.row = 0;
    this.top = 0;
    this.filter();
  }

  /** Returns true when the key was used. */
  handle(key: Key): boolean {
    if (key === 'back' || key === 'guide') {
      this.close();
      return true;
    }
    if (key === 'red' || key === 'green') {
      this.switchTab(key === 'red' ? -1 : 1);
      return this.render(), true;
    }
    if (this.onTabs || !this.channels.length) {
      if (key === 'left' || key === 'right') this.switchTab(key === 'left' ? -1 : 1);
      else if ((key === 'down' || key === 'ok') && this.channels.length) this.onTabs = false;
      else if (key === 'down' || key === 'ok' || key === 'up') this.onTabs = true;
      else return false;
      return this.render(), true;
    }
    switch (key) {
      case 'up':
        if (this.row === 0) this.onTabs = true;
        else this.moveRow(-1);
        break;
      case 'down':
        this.moveRow(1);
        break;
      case 'chup':
        this.moveRow(-ROWS);
        break;
      case 'chdown':
        this.moveRow(ROWS);
        break;
      case 'left':
        this.moveTime(-1);
        break;
      case 'right':
        this.moveTime(1);
        break;
      case 'blue':
        this.o.toggleFavourite(this.channels[this.row].id);
        if (this.tabs[this.tab] === FAVOURITES) this.filter();
        break;
      case 'ok':
        this.close();
        this.o.onTune(this.channels[this.row].id);
        return true;
      default:
        return false;
    }
    this.render();
    return true;
  }

  private moveRow(d: number) {
    this.row = Math.max(0, Math.min(this.channels.length - 1, this.row + d));
    if (this.row < this.top) this.top = this.row;
    if (this.row >= this.top + ROWS) this.top = this.row - ROWS + 1;
  }

  private moveTime(d: number) {
    const progs = this.channels[this.row].programmes;
    const cur = this.selected();
    const min = Math.max(this.from, Date.now());
    if (d > 0) {
      const next = progs.find((p) => p.start > this.at && (!cur || p.start >= cur.end));
      this.at = next ? next.start : Math.min(this.at + HALF_HOUR, this.from + SPAN - 1);
    } else {
      const prev = [...progs].reverse().find((p) => p.end <= (cur ? cur.start : this.at) && p.end > min);
      this.at = prev ? Math.max(prev.start, min) : Math.max(this.at - HALF_HOUR, min);
    }
    // Keep the cursor in view, moving the window in half-hour steps.
    while (this.at >= this.viewStart + VIEW && this.viewStart + VIEW < this.from + SPAN) this.viewStart += HALF_HOUR;
    while (this.at < this.viewStart && this.viewStart > this.from) this.viewStart -= HALF_HOUR;
  }

  private selected(): ScheduleItem | undefined {
    return this.channels[this.row]?.programmes.find((p) => p.start <= this.at && p.end > this.at);
  }

  private render() {
    const sel = this.onTabs ? undefined : this.selected();
    const ch = this.channels[this.row];
    const pct = (t: number) => ((t - this.viewStart) / VIEW) * 100;
    const favs = new Set(this.o.favourites());

    const title = h('div', { className: 'guide-bar' }, h('span', {}, `TV Guide · ${this.tabs[this.tab]}`), h('span', { className: 'guide-clock' }, longClock(Date.now())));
    const tabs = h(
      'div',
      { className: 'guide-tabs' + (this.onTabs ? ' active' : '') },
      ...this.tabs.map((t, i) => h('span', { className: i === this.tab ? 'focus' : '' }, t)),
    );
    const details = h(
      'div',
      { className: 'guide-details' },
      h('div', { className: 'guide-title' }, sel ? label(sel) : ch ? 'No programme' : ''),
      h('div', { className: 'guide-sub' }, ch ? `${ch.number}  ${ch.name}` + (sel ? `   ${clock(sel.start)} – ${clock(sel.end)}` : '') : ''),
    );

    const ruler = h('div', { className: 'guide-ruler' });
    for (let t = this.viewStart; t < this.viewStart + VIEW; t += HALF_HOUR) ruler.append(h('span', { style: `left:${pct(t)}%` }, clock(t)));

    const rows = this.channels.slice(this.top, this.top + ROWS).map((c, i) => {
      const focusedRow = !this.onTabs && this.top + i === this.row;
      const lane = h('div', { className: 'guide-lane' });
      for (const p of c.programmes) {
        if (p.end <= this.viewStart || p.start >= this.viewStart + VIEW) continue;
        const left = Math.max(0, pct(p.start));
        const right = Math.min(100, pct(p.end));
        const cell = h('div', { className: 'guide-cell' }, label(p));
        cell.style.left = `${left}%`;
        cell.style.width = `${right - left}%`;
        if (focusedRow && p === sel) cell.classList.add('focus');
        lane.append(cell);
      }
      const name = h('div', { className: 'guide-ch' }, h('span', { className: 'num' }, String(c.number)));
      if (c.logoUrl) name.append(h('img', { src: c.logoUrl, alt: '' }));
      else name.append(h('span', {}, c.name));
      if (favs.has(c.id)) name.append(h('span', { className: 'fav' }));
      return h('div', { className: 'guide-row' + (focusedRow ? ' current' : '') }, name, lane);
    });
    const empty = this.channels.length
      ? []
      : [h('div', { className: 'guide-empty' }, this.tabs[this.tab] === FAVOURITES ? 'No favourites yet. Press the blue button on a channel to add it.' : 'No channels here.')];

    const nowLine = h('div', { className: 'guide-now' });
    const np = pct(Date.now());
    nowLine.style.left = `${np}%`;
    nowLine.hidden = np < 0 || np > 100;

    const keys = h(
      'div',
      { className: 'guide-keys' },
      h('span', {}, h('i', { className: 'key red' }), 'Previous category'),
      h('span', {}, h('i', { className: 'key green' }), 'Next category'),
      h('span', {}, h('i', { className: 'key blue' }), 'Favourite'),
    );

    this.el.replaceChildren(
      title,
      // The classic theme shows the live picture in the preview box.
      h('div', { className: 'guide-top' }, details, h('div', { className: 'guide-preview' })),
      tabs,
      h('div', { className: 'guide-head' }, h('div', { className: 'guide-ch' }), ruler),
      h('div', { className: 'guide-grid' }, h('div', { className: 'guide-nowwrap' }, nowLine), ...rows, ...empty),
      keys,
    );
  }
}
