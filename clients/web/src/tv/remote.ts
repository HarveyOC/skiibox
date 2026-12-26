// TV side of the phone remote: gets a pairing code and listens for key presses from paired phones.
import qrcode from 'qrcode-generator';
import { api } from '../api';
import type { Key } from './keys';
import { h } from './util';

const STORE = 'skiibox.tv.remote';

interface Reg {
  tvId: string;
  secret: string;
  code: string;
  expires: number;
}

export class PhoneRemote {
  private reg: Reg | null = null;
  private source: EventSource | null = null;
  private retry = 0;

  constructor(
    private onKey: (key: Key, digit?: number) => void,
    public onPaired: () => void = () => {},
  ) {}

  async start() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { tvId: string; secret: string } | null;
      this.reg = await api<Reg>('POST', '/api/remote/register', saved ?? {});
      localStorage.setItem(STORE, JSON.stringify({ tvId: this.reg.tvId, secret: this.reg.secret }));
    } catch {
      this.again();
      return;
    }
    // The server restarted and forgot this TV: register again.
    this.listen(this.reg, () => this.again());
  }

  /** Before anyone is signed in: phones paired earlier keep working, but new ones can't pair. */
  resume() {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { tvId: string; secret: string } | null;
    if (saved) this.listen(saved, () => {});
  }

  private listen(tv: { tvId: string; secret: string }, onClosed: () => void) {
    this.source?.close();
    const es = new EventSource(`/api/remote/events?tv=${encodeURIComponent(tv.tvId)}&secret=${encodeURIComponent(tv.secret)}`);
    this.source = es;
    es.onmessage = (e) => {
      const m = JSON.parse(e.data) as { type: string; key?: Key; digit?: number };
      if (m.type === 'paired') this.onPaired();
      else if (m.type === 'key' && m.key) this.onKey(m.key, m.digit);
    };
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) onClosed();
    };
  }

  private again() {
    clearTimeout(this.retry);
    this.retry = window.setTimeout(() => void this.start(), 5000);
  }

  /** The pairing screen: a QR code for the phone's camera, plus the code to type. */
  async panel(): Promise<HTMLElement> {
    if (!this.reg || this.reg.expires < Date.now() + 60_000) await this.start();
    if (!this.reg) return h('div', { className: 'remote-box' }, h('h2', {}, 'Phone remote'), h('p', {}, "Couldn't reach skiibox. Try again shortly."));
    const url = `${location.origin}/remote?code=${this.reg.code}`;
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    const img = h('div', { className: 'remote-qr' });
    img.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    return h(
      'div',
      { className: 'remote-box' },
      h('h2', {}, 'Phone remote'),
      img,
      h('p', {}, 'Scan with your phone camera (on your home Wi-Fi),'),
      h('p', {}, 'or open ', h('strong', {}, `${location.origin}/remote`), ' and enter'),
      h('div', { className: 'remote-code' }, this.reg.code.replace(/(\d{3})(\d{3})/, '$1 $2')),
      h('p', { className: 'muted' }, 'Press Back to close.'),
    );
  }
}
