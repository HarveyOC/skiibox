import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { MultipartFile } from '@fastify/multipart';

const run = promisify(execFile);

export const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'];
export const AUDIO_EXT = ['.mp3', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.wav'];
export const VIDEO_EXT = ['.mp4', '.m4v', '.mkv', '.webm', '.mov', '.ts'];

export class MediaStore {
  readonly logos: string;
  readonly idents: string;
  readonly assets: string;

  constructor(dataDir: string) {
    this.logos = path.join(dataDir, 'logos');
    this.idents = path.join(dataDir, 'idents');
    this.assets = path.join(dataDir, 'assets');
    for (const d of [this.logos, this.idents, this.assets]) fs.mkdirSync(d, { recursive: true });
  }

  /** Saves an upload under a random name. Returns the stored file name. */
  async save(file: MultipartFile, dir: string, allowed: string[]): Promise<string> {
    const ext = path.extname(file.filename).toLowerCase();
    if (!allowed.includes(ext)) {
      file.file.resume();
      throw new Error(`File type must be one of ${allowed.join(', ')}`);
    }
    const name = `${randomUUID()}${ext}`;
    await pipeline(file.file, fs.createWriteStream(path.join(dir, name)));
    if (file.file.truncated) {
      this.remove(dir, name);
      throw new Error('File is too large');
    }
    return name;
  }

  remove(dir: string, name: string | null) {
    if (name) fs.rmSync(path.join(dir, path.basename(name)), { force: true });
  }
}

/** Reads a video's duration with ffprobe (metadata only, no decoding). */
export async function probeDurationMs(file: string): Promise<number> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  const secs = parseFloat(stdout.trim());
  if (!Number.isFinite(secs) || secs <= 0) throw new Error('Could not read the video length');
  return Math.round(secs * 1000);
}
