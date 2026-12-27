// Picks the town for the SKIIFAX forecast: type a name, press OK to search, then choose from the matches.
import type { Town, TownMatch } from '@skiibox/shared';
import type { Key } from './keys';
import { h } from './util';

interface TownPickerOptions {
  api: <T>(path: string) => Promise<T>;
  onPick: (town: Town) => void;
  onBack: () => void;
}

export class TownPicker {
  private input = h('input', { placeholder: 'Town or city' });
  private list = h('div');
  private message = h('p', {}, 'Type a town, then press OK.');
  readonly el = h('div', { className: 'settings-box town-box' }, h('h2', {}, 'Weather town'), this.input, this.list, this.message);
  private matches: TownMatch[] = [];
  /** The chosen match, or -1 while typing. */
  private at = -1;
  private searches = 0;

  constructor(private opts: TownPickerOptions) {}

  focus() {
    this.input.focus();
  }

  handle(key: Key) {
    if (key === 'back') return this.opts.onBack();
    if (key === 'ok') {
      if (this.at < 0) return void this.search();
      const { name, lat, lon } = this.matches[this.at];
      return this.opts.onPick({ name, lat, lon });
    }
    if (key === 'down') this.at = Math.min(this.matches.length - 1, this.at + 1);
    else if (key === 'up') this.at = Math.max(-1, this.at - 1);
    this.render();
  }

  private async search() {
    const q = this.input.value.trim();
    if (q.length < 2) return;
    const n = ++this.searches;
    this.message.textContent = 'Searching…';
    let matches: TownMatch[] = [];
    let message = '';
    try {
      matches = await this.opts.api<TownMatch[]>(`/api/towns?q=${encodeURIComponent(q)}`);
      if (!matches.length) message = `No town called "${q}".`;
    } catch (ex) {
      message = (ex as Error).message;
    }
    if (n !== this.searches) return;
    this.matches = matches;
    this.at = matches.length ? 0 : -1;
    this.message.textContent = message;
    this.render();
  }

  private render() {
    if (this.at < 0) this.input.focus();
    else this.input.blur();
    this.list.replaceChildren(
      ...this.matches.map((m, i) => h('div', { className: 'settings-row' + (i === this.at ? ' focus' : '') }, h('span', {}, m.name), h('small', {}, m.region))),
    );
  }
}
