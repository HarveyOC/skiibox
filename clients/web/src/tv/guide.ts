// Programme guide: categories along the top, channels down the left, time across.
// Fetches six hours and shows two at a time.
import type { GuideChannel, ScheduleItem } from '@skiibox/shared';
import { label } from '../player';
import type { Key } from './keys';
import { icon } from './icons';
import { ShaderBackground } from './shader';
import { h, longClock, shortClock } from './util';

const HALF_HOUR = 30 * 60_000;
const SPAN = 6 * 60 * 60_000; // data fetched per open
const VIEW = 4 * HALF_HOUR; // visible width (modern)
const CLASSIC_VIEW = 3 * HALF_HOUR;
const ROWS = 5; // visible rows (modern)
const CLASSIC_ROWS = 10;

const ALL = 'All Channels';
const FAVOURITES = 'Favourites';

export interface GuideOptions {
  api: <T>(path: string) => Promise<T>;
  onTune: (channelId: string) => void;
  /** Category names from Settings, in order. */
  categories: () => string[];
  favourites: () => string[];
  toggleFavourite: (channelId: string) => void;
  /** The viewer's reduce motion setting: no animated background, fades or slides. */
  reduceMotion: () => boolean;
}

/** The modern guide's parts that stay put between renders, so artwork can crossfade. */
interface Modern {
  root: HTMLElement;
  backs: [HTMLImageElement, HTMLImageElement];
  front: number;
  logo: HTMLImageElement;
  kicker: HTMLElement;
  title: HTMLElement;
  meta: HTMLElement;
  progress: HTMLElement;
  tabsWrap: HTMLElement;
  tabs: HTMLElement;
  pill: HTMLElement;
  clock: HTMLElement;
  grid: HTMLElement;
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

  private m: Modern | null = null;
  private shader = new ShaderBackground();
  private shaderOn = false;
  private artId: string | null | undefined = undefined;
  private artTimer = 0;

  constructor(private o: GuideOptions) {}

  /** The classic theme is laid out like a 2000s satellite guide: full screen, ten rows, no picture. */
  private get classic() {
    return document.body.classList.contains('theme-classic');
  }

  private get view() {
    return this.classic ? CLASSIC_VIEW : VIEW;
  }

  private get rows() {
    return this.classic ? CLASSIC_ROWS : ROWS;
  }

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
    this.top = Math.max(0, Math.min(this.row - 2, this.channels.length - this.rows));
    this.render();
  }

  /** Redraws after a theme change: the layout, the background colours and any background image. */
  restyle() {
    if (!this.isOpen || !this.all.length) return;
    this.shader.stop();
    this.shaderOn = false;
    this.render();
  }

  close() {
    this.shader.stop();
    this.shaderOn = false;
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
    this.top = Math.max(0, Math.min(this.top, this.channels.length - this.rows));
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
        this.moveRow(-this.rows);
        break;
      case 'chdown':
        this.moveRow(this.rows);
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

  /** Moves the cursor to a channel number, switching to All Channels if this tab hasn't got it. */
  jump(n: number): boolean {
    if (!this.all.some((c) => c.number === n)) return false;
    if (!this.channels.some((c) => c.number === n)) {
      this.tab = 0;
      this.filter();
    }
    this.onTabs = false;
    this.moveRow(this.channels.findIndex((c) => c.number === n) - this.row);
    this.render();
    return true;
  }

  private moveRow(d: number) {
    this.row = Math.max(0, Math.min(this.channels.length - 1, this.row + d));
    if (this.row < this.top) this.top = this.row;
    if (this.row >= this.top + this.rows) this.top = this.row - this.rows + 1;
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
    while (this.at >= this.viewStart + this.view && this.viewStart + this.view < this.from + SPAN) this.viewStart += HALF_HOUR;
    while (this.at < this.viewStart && this.viewStart > this.from) this.viewStart -= HALF_HOUR;
  }

  private selected(): ScheduleItem | undefined {
    return this.channels[this.row]?.programmes.find((p) => p.start <= this.at && p.end > this.at);
  }

  private render() {
    if (this.classic) return this.renderClassic();
    return this.renderModern();
  }

  private modernParts(): Modern {
    if (this.m && this.m.root.parentNode === this.el) return this.m;
    if (!this.m) {
      const img = (className: string) => {
        const i = h('img', { className, alt: '' });
        i.decoding = 'async';
        return i;
      };
      const backs: [HTMLImageElement, HTMLImageElement] = [img('mg-back'), img('mg-back')];
      const logo = img('mg-logo');
      const kicker = h('div', { className: 'mg-kicker' });
      const title = h('div', { className: 'mg-title' });
      const meta = h('div', { className: 'mg-meta' });
      const progress = h('div', { className: 'mg-progress' }, h('i', {}));
      const tabs = h('div', { className: 'mg-tabs' });
      const pill = h('i', { className: 'mg-pill' });
      const tabsWrap = h('div', { className: 'mg-tabwrap' }, pill, tabs);
      const clock = h('div', { className: 'mg-clock' });
      const grid = h('div', { className: 'mg-grid' });
      const keys = h(
        'div',
        { className: 'guide-keys' },
        h('span', {}, h('i', { className: 'key red' }), 'Previous category'),
        h('span', {}, h('i', { className: 'key green' }), 'Next category'),
        h('span', {}, h('i', { className: 'key blue' }), 'Favourite'),
        h('span', {}, h('b', { className: 'okkey' }, 'OK'), 'Watch'),
      );
      const root = h(
        'div',
        { className: 'mg' },
        this.shader.el,
        h('div', { className: 'mg-bgimg' }),
        h('div', { className: 'mg-hero' }, ...backs, h('div', { className: 'mg-shade' }), h('div', { className: 'mg-info' }, kicker, logo, title, meta, progress)),
        h('div', { className: 'mg-bar' }, tabsWrap, clock),
        grid,
        keys,
      );
      this.m = { root, backs, front: 0, logo, kicker, title, meta, progress, tabsWrap, tabs, pill, clock, grid };
    }
    this.el.replaceChildren(this.m.root);
    return this.m;
  }

  /** Loads the show's backdrop and logo after a short pause, then crossfades to them. */
  private setArt(id: string | null) {
    if (id === this.artId) return;
    this.artId = id;
    const m = this.m!;
    clearTimeout(this.artTimer);
    m.logo.classList.remove('on');
    // The show's logo stands in for its name; the name only appears if there's no logo.
    m.title.classList.toggle('hide', !!id);
    if (!id) {
      m.backs.forEach((b) => b.classList.remove('on'));
      return;
    }
    this.artTimer = window.setTimeout(() => {
      const next = m.backs[m.front ^ 1];
      next.onload = () => {
        if (this.artId !== id) return;
        next.classList.add('on');
        m.backs[m.front].classList.remove('on');
        m.front ^= 1;
      };
      next.onerror = () => {
        if (this.artId === id) m.backs[m.front].classList.remove('on');
      };
      next.src = `/api/art/${encodeURIComponent(id)}/backdrop`;
      m.logo.onload = () => {
        if (this.artId !== id) return;
        m.logo.classList.add('on');
        m.title.classList.add('hide');
      };
      m.logo.onerror = () => {
        if (this.artId === id) m.title.classList.remove('hide');
      };
      m.logo.src = `/api/art/${encodeURIComponent(id)}/logo`;
    }, 150);
  }

  private renderModern() {
    const m = this.modernParts();
    const still = this.o.reduceMotion();
    document.body.classList.toggle('reduce-motion', still);
    // A theme's background image replaces the animated background.
    const image = getComputedStyle(document.documentElement).getPropertyValue('--bg-image').trim();
    const hasImage = !!image && image !== 'none';
    m.root.classList.toggle('has-image', hasImage);
    if (!this.shaderOn && !hasImage) {
      this.shaderOn = true;
      this.shader.start(still);
    }
    const now = Date.now();
    const sel = this.onTabs ? undefined : this.selected();
    const ch = this.channels[this.row];
    const p = sel ?? ch?.programmes.find((x) => x.start <= now && x.end > now);
    const live = !!p && p.start <= now && p.end > now;

    m.kicker.replaceChildren(
      ...(ch ? [h('span', { className: 'mg-chip' + (live ? ' live' : '') }, live ? 'On now' : 'Later'), `${ch.number}  ${ch.name}`] : []),
    );
    m.title.textContent = p ? label(p) : ch ? 'Nothing scheduled' : '';
    m.meta.replaceChildren(...(p ? [icon('clock'), `${shortClock(p.start)} – ${shortClock(p.end)}  ·  ${Math.round((p.end - p.start) / 60_000)} min`] : []));
    m.progress.hidden = !live;
    if (live) (m.progress.firstChild as HTMLElement).style.width = `${((now - p!.start) / (p!.end - p!.start)) * 100}%`;
    this.setArt(p?.jellyfinId ?? null);

    m.tabs.replaceChildren(...this.tabs.map((t, i) => h('span', { className: i === this.tab ? 'on' : '' }, t)));
    m.tabsWrap.classList.toggle('active', this.onTabs);
    const on = m.tabs.children[this.tab] as HTMLElement;
    m.pill.style.width = `${on.offsetWidth}px`;
    m.pill.style.transform = `translateX(${on.offsetLeft}px)`;
    m.clock.textContent = longClock(now);

    const pct = (t: number) => ((t - this.viewStart) / this.view) * 100;
    const ruler = h('div', { className: 'guide-ruler' });
    for (let t = this.viewStart; t < this.viewStart + this.view; t += HALF_HOUR) ruler.append(h('span', { style: `left:${pct(t)}%` }, shortClock(t)));
    const nowLine = h('div', { className: 'guide-now' });
    const np = pct(now);
    nowLine.style.left = `${np}%`;
    nowLine.hidden = np < 0 || np > 100;
    m.grid.replaceChildren(
      h('div', { className: 'guide-head' }, h('div', { className: 'guide-ch' }), ruler),
      h(
        'div',
        { className: 'guide-grid' },
        h('div', { className: 'guide-nowwrap' }, nowLine),
        ...this.gridRows(sel, pct, new Set(this.o.favourites()), false),
        ...this.emptyMsg(),
      ),
    );
  }

  private gridRows(sel: ScheduleItem | undefined, pct: (t: number) => number, favs: Set<string>, classic: boolean) {
    return this.channels.slice(this.top, this.top + this.rows).map((c, i) => {
      const focusedRow = !this.onTabs && this.top + i === this.row;
      const lane = h('div', { className: 'guide-lane' });
      for (const p of c.programmes) {
        if (p.end <= this.viewStart || p.start >= this.viewStart + this.view) continue;
        const left = Math.max(0, pct(p.start));
        const right = Math.min(100, pct(p.end));
        const cell = h('div', { className: 'guide-cell' }, label(p));
        cell.style.left = `${left}%`;
        cell.style.width = `${right - left}%`;
        if (focusedRow && p === sel) cell.classList.add('focus');
        lane.append(cell);
      }
      const name = h('div', { className: 'guide-ch' }, h('span', { className: 'num' }, String(c.number)));
      if (c.logoUrl && !classic) name.append(h('img', { src: c.logoUrl, alt: '' }));
      else name.append(h('span', {}, c.name));
      if (favs.has(c.id)) name.append(h('span', { className: 'fav' }));
      return h('div', { className: 'guide-row' + (focusedRow ? ' current' : '') }, name, lane);
    });
  }

  private emptyMsg() {
    return this.channels.length
      ? []
      : [h('div', { className: 'guide-empty' }, this.tabs[this.tab] === FAVOURITES ? 'No favourites yet. Press the blue button on a channel to add it.' : 'No channels here.')];
  }

  private renderClassic() {
    this.shader.stop();
    this.shaderOn = false;
    const sel = this.onTabs ? undefined : this.selected();
    const pct = (t: number) => ((t - this.viewStart) / this.view) * 100;
    const favs = new Set(this.o.favourites());
    const name = this.tabs[this.tab].toUpperCase();
    const head = h(
      'div',
      { className: 'cg-head' },
      // Placeholder until a real logo is designed.
      h('div', { className: 'cg-logo' }, 'skiibox'),
      h(
        'div',
        {},
        h('div', { className: 'cg-clock' }, longClock(Date.now())),
        h('div', { className: 'cg-title' + (this.onTabs ? ' active' : '') }, this.onTabs ? `◀ ${name} ▶` : name),
      ),
    );
    const ruler = h('div', { className: 'guide-ruler' });
    for (let t = this.viewStart; t < this.viewStart + this.view; t += HALF_HOUR) ruler.append(h('span', { style: `left:${pct(t)}%` }, shortClock(t)));
    const sameDay = new Date(this.viewStart).toDateString() === new Date().toDateString();
    const dayLabel = sameDay ? 'Today' : new Date(this.viewStart).toLocaleDateString('en-GB', { weekday: 'short' });
    const more = this.top + this.rows < this.channels.length;
    const keys = h(
      'div',
      { className: 'guide-keys' },
      h('span', {}, h('i', { className: 'key red' }), 'Previous category'),
      h('span', {}, h('i', { className: 'key green' }), 'Next category'),
      h('span', {}, h('i', { className: 'key blue' }), 'Favourite'),
    );
    this.el.replaceChildren(
      head,
      h('div', { className: 'guide-head' }, h('div', { className: 'guide-ch' }, dayLabel), ruler, h('i', { className: 'cg-arrow up' + (this.top > 0 ? '' : ' off') })),
      h('div', { className: 'guide-grid' }, ...this.gridRows(sel, pct, favs, true), ...this.emptyMsg()),
      h('div', { className: 'cg-foot' }, keys, h('i', { className: 'cg-arrow down' + (more ? '' : ' off') })),
      h('div', { className: 'cg-hint' }, 'Press ', h('b', {}, 'OK'), ' to watch'),
    );
  }
}
