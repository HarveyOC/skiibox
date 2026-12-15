export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const el: HTMLElementTagNameMap[K] = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') el.setAttribute('style', String(v));
    else (el as unknown as Record<string, unknown>)[k] = v;
  }
  el.append(...kids);
  return el;
}

export const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** "6.18am Tue 15 Dec", as on a 2000s satellite banner. */
export function longClock(t: number) {
  const d = new Date(t);
  const hr = d.getHours();
  const time = `${hr % 12 || 12}.${String(d.getMinutes()).padStart(2, '0')}${hr < 12 ? 'am' : 'pm'}`;
  return `${time} ${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })}`;
}

/** "9.30am": short form of the same clock. */
export function shortClock(t: number) {
  const d = new Date(t);
  const hr = d.getHours();
  return `${hr % 12 || 12}.${String(d.getMinutes()).padStart(2, '0')}${hr < 12 ? 'am' : 'pm'}`;
}
