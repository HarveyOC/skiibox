// On-screen number pad for profile PINs. Works with arrows and OK, or the remote's number keys.
import type { Key } from './keys';
import { h } from './util';

const LENGTH = 4;
const COLS = 3;

interface PinPadOptions {
  title: string;
  message?: string;
  /** Called with a full PIN. Return a message to clear the pad and ask again. */
  onPin: (pin: string) => string | void;
  onBack: () => void;
  onForgot?: () => void;
}

export class PinPad {
  readonly el = h('div', { className: 'pin-box' });
  private pin = '';
  private message: string;
  private focus = 4;
  private keys: string[];

  constructor(private opts: PinPadOptions) {
    this.message = opts.message ?? '';
    this.keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Delete', '0', 'Back'];
    if (opts.onForgot) this.keys.push('Forgot PIN?');
    this.render();
  }

  handle(key: Key, digit?: number) {
    const last = this.keys.length - 1;
    if (key === 'digit') return this.type(String(digit));
    if (key === 'back') return this.opts.onBack();
    if (key === 'ok') return this.press(this.keys[this.focus]);
    if (key === 'left' && this.focus % COLS > 0) this.focus--;
    else if (key === 'right' && this.focus % COLS < COLS - 1 && this.focus < last) this.focus++;
    else if (key === 'up' && this.focus >= COLS) this.focus = this.focus === 12 ? 10 : this.focus - COLS;
    else if (key === 'down') this.focus = this.focus < 9 ? this.focus + COLS : last === 12 ? 12 : this.focus;
    this.render();
  }

  private press(k: string) {
    if (k === 'Back') return this.opts.onBack();
    if (k === 'Forgot PIN?') return this.opts.onForgot!();
    if (k !== 'Delete') return this.type(k);
    this.pin = this.pin.slice(0, -1);
    this.render();
  }

  private type(d: string) {
    this.message = '';
    this.pin += d;
    if (this.pin.length === LENGTH) {
      const pin = this.pin;
      this.pin = '';
      this.message = this.opts.onPin(pin) ?? '';
    }
    this.render();
  }

  private render() {
    this.el.replaceChildren(
      h('h2', {}, this.opts.title),
      h('div', { className: 'pin-dots' }, ...Array.from({ length: LENGTH }, (_, i) => h('i', { className: i < this.pin.length ? 'on' : '' }))),
      h('div', { className: 'pin-msg' }, this.message),
      h('div', { className: 'pin-keys' }, ...this.keys.map((k, i) => h('span', { className: [i === this.focus ? 'focus' : '', k.length > 1 ? 'word' : '', i === 12 ? 'wide' : ''].join(' ').trim() }, k))),
    );
  }
}
