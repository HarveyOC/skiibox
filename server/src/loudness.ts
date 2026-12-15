// Loudness of ads and idents, measured once with ffmpeg's EBU R128 meter, so the TV can turn loud
// ones down to the level of a typical programme. Programmes themselves are never measured.
import { execFile } from 'node:child_process';
import type { Store } from './db.js';

/** Roughly where broadcast and streaming programmes sit. Ads louder than this are turned down to it. */
export const TARGET_LUFS = -24;

/** Linear volume (0–1) for an item measured at `lufs`. Never above 1: the TV can't make things louder. */
export function gainFor(lufs: number | null | undefined): number | null {
  if (lufs == null || !Number.isFinite(lufs)) return null;
  return Math.min(1, Math.pow(10, (TARGET_LUFS - lufs) / 20));
}

export type Measure = (input: string) => Promise<number | null>;

/** Integrated loudness of a file or URL, or null if it has no audio or ffmpeg can't read it. */
export const ffmpegMeasure: Measure = (input) =>
  new Promise((resolve, reject) => {
    execFile(
      'ffmpeg',
      ['-nostats', '-hide_banner', '-i', input, '-vn', '-sn', '-dn', '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'],
      { maxBuffer: 4 * 1024 * 1024, timeout: 10 * 60_000 },
      (err, _out, stderr) => {
        if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return reject(err);
        const all = [...String(stderr).matchAll(/I:\s+(-?\d+(?:\.\d+)?) LUFS/g)];
        const v = all.length ? Number(all[all.length - 1][1]) : NaN;
        // -70 is the meter's floor: silence.
        resolve(!err && Number.isFinite(v) && v > -70 ? v : null);
      },
    );
  });

/** Measures queued items one at a time in the background. */
export class LoudnessQueue {
  private queue = new Map<string, string>();
  private busy = false;
  private disabled = false;

  constructor(
    private store: Store,
    private measure: Measure = ffmpegMeasure,
    private log: (msg: string) => void = () => {},
  ) {}

  /** Adds items (key: Jellyfin id or "file:<name>"; input: URL or path) not measured yet. */
  add(items: { key: string; input: string }[]) {
    if (this.disabled) return;
    const known = this.store.loudnessKeys();
    for (const i of items) if (!known.has(i.key)) this.queue.set(i.key, i.input);
    void this.drain();
  }

  get pending() {
    return this.queue.size;
  }

  /** Resolves once the queue is empty. For tests. */
  async idle() {
    while (this.busy || this.queue.size) await new Promise((r) => setTimeout(r, 5));
  }

  private async drain() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let next = this.queue.entries().next(); !next.done; next = this.queue.entries().next()) {
        const [key, input] = next.value;
        this.queue.delete(key);
        let lufs: number | null = null;
        try {
          lufs = await this.measure(input);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
            this.disabled = true;
            this.queue.clear();
            this.log('ffmpeg not found: ad volumes will not be evened out');
            return;
          }
        }
        // Saved even when unreadable, so it isn't retried on every build.
        this.store.setLoudness(key, lufs);
      }
    } finally {
      this.busy = false;
    }
  }
}
