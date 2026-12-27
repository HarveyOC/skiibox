import { describe, expect, it } from 'vitest';
import type { SkiifaxPage } from '@skiibox/shared';
import { Skiifax } from '../src/skiifax/index.js';
import { wrap } from '../src/skiifax/pages.js';
import { DEFAULT_PLACE, parseFeed } from '../src/skiifax/sources.js';
import { fakeSources, NOW, rss } from './skiifaxData.js';

const textOf = (pages: SkiifaxPage[], n: number, sub = 0) =>
  pages
    .find((p) => p.number === n)!
    .subpages[sub].text.map((t) => t.text)
    .join('\n');

describe('skiifax', () => {
  it('reads feeds, skipping adverts and tidying text', () => {
    const s = parseFeed(rss('news'));
    expect(s).toHaveLength(10);
    expect(s[1].summary).toContain('£300');
    expect(s[2].title).toBe("Museum reopens after 'remarkable' five-year restoration");
    expect(s[6].title).toBe("Lighthouse keeper's diaries go on display");
    expect(s[0].published).toBe(Date.UTC(2026, 11, 27, 10, 5));
  });

  it('wraps long lines and words', () => {
    expect(wrap('one two three', 7)).toEqual(['one two', 'three']);
    expect(wrap('a abcdefghij', 4)).toEqual(['a', 'abcd', 'efgh', 'ij']);
  });

  it('lays every page out inside the grid, with links that lead somewhere', async () => {
    const pages = await new Skiifax('Europe/London', () => {}, fakeSources, () => NOW).pages(DEFAULT_PLACE);
    const numbers = new Set(pages.map((p) => p.number));
    expect(numbers.size).toBe(pages.length);
    for (const p of pages)
      for (const s of p.subpages) {
        for (const t of s.text) {
          expect(t.row, `P${p.number} ${t.text}`).toBeGreaterThanOrEqual(1);
          expect(t.row + (t.tall ? 1 : 0), `P${p.number} ${t.text}`).toBeLessThanOrEqual(23);
          expect(t.col + t.text.length, `P${p.number} ${t.text}`).toBeLessThanOrEqual(40);
        }
        for (const l of s.links) expect(numbers.has(l.page)).toBe(true);
      }
    expect(textOf(pages, 102)).toContain('Forecasters say');
    // The match being played comes before yesterday's.
    expect(textOf(pages, 340)).toMatch(/Bournemouth\n 2-2 \n[\s\S]*Sat 26 Dec/);
    expect(textOf(pages, 340)).toMatch(/Everton\n  v  \nWest Ham\nOff/);
    expect(pages.find((p) => p.number === 341)!.subpages.length).toBe(2);
    expect(textOf(pages, 342)).toContain('Burnley');
    expect(textOf(pages, 401)).toContain('9°C');
  });

  it('shares fetches, and says so when a source is down', async () => {
    let clock = NOW;
    let calls = 0;
    let down = false;
    const c = new Skiifax(
      'Europe/London',
      () => {},
      async (url) => {
        calls++;
        if (down && url.includes('bbci')) throw new Error('offline');
        return fakeSources(url);
      },
      () => clock,
    );
    await Promise.all([c.pages(DEFAULT_PLACE), c.pages(DEFAULT_PLACE)]);
    expect(calls).toBe(10);
    down = true;
    clock += 10 * 60_000;
    expect(textOf(await c.pages(DEFAULT_PLACE), 101)).toContain('Storm warnings');
    clock += 7 * 60 * 60_000;
    const pages = await c.pages(DEFAULT_PLACE);
    expect(textOf(pages, 101)).toContain('not available');
    expect(textOf(pages, 401)).toContain('9°C');
  });
});
