// SKIIFAX: teletext pages over the live channel, whose sound carries on. The server lays the pages out; this draws them.
import type { SkiifaxColour, SkiifaxPage, SkiifaxText } from '@skiibox/shared';
import fontUrl from '@techandsoftware/teletext-fonts/bedstead.otf?url';
import type { Key } from './keys';
import { h } from './util';

const COLS = 40;
const ROWS = 25;
const INDEX = 100;
/** Where letters sit in the font's cell. */
const ASCENT = 0.8;
const REFRESH_MS = 60_000;
const SUBPAGE_MS = 15_000;
const SEARCH_MS = 700;
const COLOURS: Record<SkiifaxColour, string> = { k: '#000', r: '#f00', g: '#0f0', y: '#ff0', b: '#00f', m: '#f0f', c: '#0ff', w: '#fff' };
const FASTEXT: { key: Key; label: string; col: number; fg: SkiifaxColour; page: number }[] = [
  { key: 'red', label: 'News', col: 1, fg: 'r', page: 101 },
  { key: 'green', label: 'Sport', col: 11, fg: 'g', page: 300 },
  { key: 'yellow', label: 'Weather', col: 21, fg: 'y', page: 400 },
  { key: 'blue', label: 'Index', col: 33, fg: 'c', page: INDEX },
];

interface SkiifaxOptions {
  api: <T>(path: string) => Promise<T>;
  reduceMotion: () => boolean;
  message: (text: string) => void;
}

export class Skiifax {
  private canvas = h('canvas');
  readonly el = h('div', { className: 'skiifax', hidden: true }, this.canvas);
  private font: Promise<unknown> | null = null;
  private pages: SkiifaxPage[] = [];
  private error = false;
  private page = INDEX;
  private sub = 0;
  private link = 0;
  private typed = '';
  /** Set while the header counts through page numbers looking for `page`. */
  private searching = false;
  private searchTimer = 0;
  private timers: number[] = [];
  private subShownAt = 0;

  constructor(private opts: SkiifaxOptions) {
    window.addEventListener('resize', () => this.isOpen && this.draw());
  }

  get isOpen() {
    return !this.el.hidden;
  }

  open() {
    this.el.hidden = false;
    this.typed = '';
    this.font ??= new FontFace('Bedstead', `url(${fontUrl})`).load().then(
      (f) => document.fonts.add(f),
      () => (this.font = null),
    );
    void this.font.then(() => this.isOpen && this.draw());
    this.go(INDEX);
    void this.load();
    this.timers = [window.setInterval(() => void this.load(), REFRESH_MS), window.setInterval(() => this.tick(), 1000)];
  }

  close() {
    this.el.hidden = true;
    this.timers.forEach(clearInterval);
    clearTimeout(this.searchTimer);
  }

  /** Returns false for keys live TV still handles: pause, and Guide, which closes SKIIFAX first. */
  handle(key: Key, digit?: number): boolean {
    const fast = FASTEXT.find((f) => f.key === key);
    if (fast) this.go(fast.page);
    else if (key === 'back') this.close();
    else if (key === 'digit') this.type(digit!);
    else if (key === 'chup') this.step(1);
    else if (key === 'chdown') this.step(-1);
    else if (key === 'right') this.stepSub(1);
    else if (key === 'left') this.stepSub(-1);
    else if (key === 'up' || key === 'down') {
      const d = key === 'up' ? -1 : 1;
      const links = this.links;
      if (!links.length) this.step(d);
      else {
        this.link = Math.max(0, Math.min(links.length - 1, this.link + d));
        this.draw();
      }
    } else if (key === 'ok') {
      const l = this.links[this.link];
      if (l) this.go(l.page);
    } else if (key === 'guide') {
      this.close();
      return false;
    } else return key !== 'play' && key !== 'pause' && key !== 'playpause';
    return true;
  }

  private get current() {
    return this.pages.find((p) => p.number === this.page);
  }

  private get links() {
    return (!this.searching && this.current?.subpages[this.sub]?.links) || [];
  }

  private async load() {
    try {
      this.pages = await this.opts.api<SkiifaxPage[]>('/api/skiifax');
      this.error = false;
    } catch {
      this.error = !this.pages.length;
    }
    // The page may have lost subpages or links, or gone.
    if (this.pages.length && !this.current) this.page = INDEX;
    this.sub = Math.min(this.sub, Math.max(0, (this.current?.subpages.length ?? 1) - 1));
    this.link = Math.min(this.link, Math.max(0, this.links.length - 1));
    if (this.isOpen) this.draw();
  }

  private type(d: number) {
    // Teletext pages run from 100 to 899.
    if (!this.typed && (d < 1 || d > 8)) return;
    this.typed += d;
    if (this.typed.length === 3) {
      const n = Number(this.typed);
      this.typed = '';
      if (this.pages.length && !this.pages.some((p) => p.number === n)) this.opts.message(`No page ${n}`);
      else return this.go(n);
    }
    this.draw();
  }

  private go(n: number) {
    this.page = n;
    this.sub = 0;
    this.link = 0;
    this.typed = '';
    this.subShownAt = Date.now();
    clearTimeout(this.searchTimer);
    this.searching = !this.opts.reduceMotion();
    const end = Date.now() + SEARCH_MS;
    const roll = () => {
      this.searching = Date.now() < end;
      this.draw();
      if (this.searching) this.searchTimer = window.setTimeout(roll, 50);
    };
    if (this.searching) roll();
    else this.draw();
  }

  /** The page before or after this one. */
  private step(d: number) {
    const i = this.pages.findIndex((p) => p.number === this.page);
    if (i >= 0) this.go(this.pages[(i + d + this.pages.length) % this.pages.length].number);
  }

  /** Left and Right go through a page's parts, then on to the next page. */
  private stepSub(d: number) {
    const n = this.sub + d;
    if (n < 0 || n >= (this.current?.subpages.length ?? 0)) return this.step(d);
    this.sub = n;
    this.subShownAt = Date.now();
    this.draw();
  }

  private tick() {
    const count = this.current?.subpages.length ?? 1;
    if (count > 1 && Date.now() - this.subShownAt >= SUBPAGE_MS) {
      this.sub = (this.sub + 1) % count;
      this.subShownAt = Date.now();
    }
    if (!this.searching) this.draw();
  }

  // ---- Drawing ----

  private draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(window.innerWidth * dpr);
    const ht = Math.round(window.innerHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== ht) {
      this.canvas.width = w;
      this.canvas.height = ht;
    }
    const ctx = this.canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, ht);
    // A 4:3 page in whole pixels, so block graphics join up.
    const ch = Math.floor((ht * 0.94) / ROWS);
    const cw = Math.floor((ch * ROWS * 4) / 3 / COLS);
    const x0 = Math.floor((w - cw * COLS) / 2);
    const y0 = Math.floor((ht - ch * ROWS) / 2);

    const put = (t: SkiifaxText) => {
      const rows = t.tall ? 2 : 1;
      const chars = [...t.text].slice(0, COLS - t.col);
      const x = x0 + t.col * cw;
      const y = y0 + t.row * ch;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (t.bg) {
        ctx.fillStyle = COLOURS[t.bg];
        ctx.fillRect(x, y, chars.length * cw, ch * rows);
      }
      ctx.fillStyle = COLOURS[t.fg ?? 'w'];
      ctx.font = `${ch}px Bedstead, monospace`;
      chars.forEach((c, i) => {
        const code = c.charCodeAt(0);
        if (code >= 0xe000 && code < 0xe040) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          for (let b = 0; b < 6; b++) {
            if (!(code & (1 << b))) continue;
            const left = x + i * cw + (b & 1 ? Math.floor(cw / 2) : 0);
            const right = x + i * cw + (b & 1 ? cw : Math.floor(cw / 2));
            const top = y + Math.round(((b >> 1) * ch) / 3);
            const bottom = y + Math.round((((b >> 1) + 1) * ch) / 3);
            ctx.fillRect(left, top, right - left, bottom - top);
          }
        } else if (c !== ' ') {
          // Letters are 0.6 as wide as they are tall in the font; stretch them to fill the cell.
          ctx.setTransform(cw / (ch * 0.6), 0, 0, rows, x + i * cw, y + ASCENT * ch * rows);
          ctx.fillText(c, 0, 0);
        }
      });
    };

    const now = new Date();
    const two = (n: number) => String(n).padStart(2, '0');
    const date = `${now.toLocaleDateString('en-GB', { weekday: 'short' })} ${two(now.getDate())} ${now.toLocaleDateString('en-GB', { month: 'short' }).slice(0, 3)}`;
    const found = this.current && !this.searching;
    const shown = found ? this.page : 100 + (Math.floor(Date.now() / 50) % 800);
    put({ row: 0, col: 1, text: `P${this.typed ? this.typed.padEnd(3, '-') : this.page}` });
    put({ row: 0, col: 7, text: `SKIIFAX ${Math.floor(shown / 100)} ${shown} ${date}`, fg: found ? 'w' : 'g' });
    put({ row: 0, col: 32, text: `${two(now.getHours())}:${two(now.getMinutes())}/${two(now.getSeconds())}`, fg: 'y' });

    if (found) {
      const { subpages } = this.current!;
      const { text, links } = subpages[this.sub];
      const l = links[this.link];
      if (l) for (let r = 0; r < l.rows; r++) put({ row: l.row + r, col: 0, text: ' '.repeat(COLS), bg: 'b' });
      text.forEach(put);
      if (subpages.length > 1) put({ row: 4, col: 35, text: `${this.sub + 1}/${subpages.length}`.padStart(4) });
    } else if (this.error) put({ row: 11, col: 1, text: "Can't reach skiibox. Trying again...", fg: 'y' });
    for (const f of FASTEXT) put({ row: 24, col: f.col, text: f.label, fg: f.fg });
  }
}
