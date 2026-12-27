// Films split by ad breaks air as several schedule items. These put them back together for what viewers read.
import type { NowPlaying, ScheduleItem } from '@skiibox/shared';

/** An item with the times of the whole programme: for a split film, from its first part to its last. */
export const whole = (i: ScheduleItem): ScheduleItem => (i.part ? { ...i, start: i.part.start, end: i.part.end } : i);

/** Is there more of this film after the next break? */
export const resumes = (i: ScheduleItem) => !!i.part && i.end < i.part.end;

/** Later programmes, each once. A film coming back after the break on now is listed at the time it resumes. */
export function comingUp(np: NowPlaying): ScheduleItem[] {
  const seen = new Set(np.item?.part ? [np.item.part.start] : []);
  const out: ScheduleItem[] = [];
  for (const i of np.upcoming) {
    if (i.kind !== 'programme') continue;
    if (i.part) {
      if (seen.has(i.part.start)) continue;
      seen.add(i.part.start);
    }
    out.push(i.part?.offsetMs ? { ...i, end: i.part.end } : whole(i));
  }
  return out;
}
