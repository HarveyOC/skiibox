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
