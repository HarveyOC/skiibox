import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/db.js';
import { ffmpegMeasure, gainFor, LoudnessQueue } from '../src/loudness.js';

describe('loudness', () => {
  it('turns loud items down to programme level, never up', () => {
    expect(gainFor(-24)).toBe(1);
    expect(gainFor(-30)).toBe(1);
    expect(gainFor(-14)).toBeCloseTo(0.316, 3);
    expect(gainFor(null)).toBeNull();
  });

  it('measures each item once and remembers failures', async () => {
    const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'skiibox-')));
    const calls: string[] = [];
    const q = new LoudnessQueue(store, async (input) => {
      calls.push(input);
      return input === 'bad' ? null : -20;
    });
    q.add([
      { key: 'a', input: 'a' },
      { key: 'b', input: 'bad' },
    ]);
    await q.idle();
    q.add([{ key: 'a', input: 'a' }]);
    await q.idle();
    expect(calls).toEqual(['a', 'bad']);
    expect([...store.loudnessKeys()].sort()).toEqual(['a', 'b']);
  });

  it.runIf(hasFfmpeg())('reads integrated loudness with ffmpeg', async () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skiibox-')), 'tone.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=3', '-af', 'volume=-6dB', f]);
    const lufs = await ffmpegMeasure(f);
    expect(lufs).toBeGreaterThan(-30);
    expect(lufs).toBeLessThan(-24);
    expect(await ffmpegMeasure(path.join(path.dirname(f), 'missing.wav'))).toBeNull();
  });
});

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
