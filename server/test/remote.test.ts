import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { RemoteHub } from '../src/remote.js';

function fakeStream() {
  const e = new EventEmitter() as EventEmitter & { chunks: string[]; writeHead: () => void; write: (s: string) => void };
  e.chunks = [];
  e.writeHead = () => {};
  e.write = (s: string) => void e.chunks.push(s);
  return e;
}

describe('phone remote', () => {
  it('pairs a phone with a code and passes key presses to the TV', () => {
    let t = 1_000_000;
    const hub = new RemoteHub(() => t);
    const tv = hub.register();
    expect(tv.code).toMatch(/^\d{6}$/);
    const s = fakeStream();
    expect(hub.attach(tv.tvId, 'wrong', s as unknown as ServerResponse)).toBe(false);
    expect(hub.attach(tv.tvId, tv.secret, s as unknown as ServerResponse)).toBe(true);
    expect(hub.join('000000' === tv.code ? '111111' : '000000')).toBeNull();
    const r = hub.join(tv.code)!;
    expect(r).toBeTruthy();
    expect(hub.send(r, 'chup')).toBe(true);
    expect(hub.send(r, 'digit', 7)).toBe(true);
    const events = s.chunks.filter((c) => c.startsWith('data:')).map((c) => JSON.parse(c.slice(5)));
    expect(events).toEqual([{ type: 'paired' }, { type: 'key', key: 'chup' }, { type: 'key', key: 'digit', digit: 7 }]);
    expect(hub.send('nope', 'ok')).toBe(false);

    // Re-registering keeps the TV and its remotes; an old code stops working.
    t += 11 * 60_000;
    const again = hub.register({ tvId: tv.tvId, secret: tv.secret });
    expect(again.tvId).toBe(tv.tvId);
    expect(hub.join(tv.code === again.code ? 'x' : tv.code)).toBeNull();
    expect(hub.send(r, 'ok')).toBe(true);
  });
});
