import { randomBytes, randomInt } from 'node:crypto';
import type { ServerResponse } from 'node:http';

/** Keys a phone may send. Matches the TV's own key names. */
export const REMOTE_KEYS = ['up', 'down', 'left', 'right', 'ok', 'back', 'chup', 'chdown', 'guide', 'playpause', 'rewind', 'forward', 'red', 'green', 'yellow', 'blue', 'digit'] as const;
export type RemoteKey = (typeof REMOTE_KEYS)[number];

const CODE_MS = 10 * 60 * 1000;
const TV_IDLE_MS = 60 * 1000;

interface Tv {
  secret: string;
  code: string;
  codeExpires: number;
  streams: Set<ServerResponse>;
  remotes: Set<string>;
  /** When the last stream closed, to forget TVs that went away. */
  idleSince: number | null;
}

const token = () => randomBytes(24).toString('base64url');

/**
 * Phone remotes on the home network. A TV gets a short code (shown as a QR code); a phone that
 * enters it can send key presses, which reach the TV over an event stream.
 */
export class RemoteHub {
  private tvs = new Map<string, Tv>();
  private byRemote = new Map<string, string>();

  constructor(private now: () => number = Date.now) {}

  /** A TV asks to be controllable. Returns its id and secret, and a fresh pairing code. */
  register(existing?: { tvId: string; secret: string }) {
    this.sweep();
    let id = existing?.tvId;
    let tv = id ? this.tvs.get(id) : undefined;
    if (!tv || tv.secret !== existing?.secret) {
      id = token();
      tv = { secret: token(), code: '', codeExpires: 0, streams: new Set(), remotes: new Set(), idleSince: this.now() };
      this.tvs.set(id, tv);
    }
    if (tv.codeExpires <= this.now()) {
      tv.code = this.newCode();
      tv.codeExpires = this.now() + CODE_MS;
    }
    return { tvId: id!, secret: tv.secret, code: tv.code, expires: tv.codeExpires };
  }

  private newCode(): string {
    const used = new Set([...this.tvs.values()].filter((t) => t.codeExpires > this.now()).map((t) => t.code));
    for (;;) {
      const c = String(randomInt(0, 1_000_000)).padStart(6, '0');
      if (!used.has(c)) return c;
    }
  }

  /** A phone enters a code. Returns a remote token, or null if the code is wrong or old. */
  join(code: string): string | null {
    this.sweep();
    for (const [id, tv] of this.tvs) {
      if (tv.code === code && tv.codeExpires > this.now()) {
        const r = token();
        tv.remotes.add(r);
        this.byRemote.set(r, id);
        this.emit(tv, { type: 'paired' });
        return r;
      }
    }
    return null;
  }

  /** Sends a key to the TV a remote is paired with. False if the remote isn't paired any more. */
  send(remote: string, key: RemoteKey, digit?: number): boolean {
    const tv = this.tvs.get(this.byRemote.get(remote) ?? '');
    if (!tv || !tv.remotes.has(remote)) return false;
    this.emit(tv, { type: 'key', key, ...(key === 'digit' ? { digit } : {}) });
    return true;
  }

  /** Attaches a TV's event stream. False if the id or secret is wrong. */
  attach(tvId: string, secret: string, res: ServerResponse): boolean {
    const tv = this.tvs.get(tvId);
    if (!tv || tv.secret !== secret) return false;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    tv.streams.add(res);
    tv.idleSince = null;
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    res.on('close', () => {
      clearInterval(ping);
      tv.streams.delete(res);
      if (!tv.streams.size) tv.idleSince = this.now();
    });
    return true;
  }

  private emit(tv: Tv, data: object) {
    for (const s of tv.streams) s.write(`data: ${JSON.stringify(data)}\n\n`);
  }

  /** Forgets TVs with no stream for a while, and their remotes. */
  private sweep() {
    for (const [id, tv] of this.tvs) {
      if (tv.idleSince !== null && this.now() - tv.idleSince > TV_IDLE_MS && tv.codeExpires <= this.now()) {
        for (const r of tv.remotes) this.byRemote.delete(r);
        this.tvs.delete(id);
      }
    }
  }
}
