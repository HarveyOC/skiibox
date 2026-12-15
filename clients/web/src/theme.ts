import type { Theme } from '@skiibox/shared';

/** Applies a theme to the page as CSS variables and a layout class (theme-modern or theme-classic). */
export function applyTheme(t: Theme) {
  const r = document.documentElement.style;
  const c = t.colours;
  r.setProperty('--bg', c.background);
  r.setProperty('--panel', c.panel);
  r.setProperty('--panel-alt', c.panelAlt);
  r.setProperty('--accent', c.accent);
  r.setProperty('--text', c.text);
  r.setProperty('--muted', c.muted);
  r.setProperty('--focus', c.focus);
  r.setProperty('--focus-text', c.focusText);
  r.setProperty('--bar', c.bar ?? c.panelAlt);
  r.setProperty('--bar-text', c.barText ?? c.text);
  r.setProperty('--font', t.font);
  r.setProperty('--radius', `${t.radius}rem`);
  r.setProperty('--bg-image', t.backgroundImage ? `url("${t.backgroundImage}")` : 'none');
  document.body.classList.remove('theme-modern', 'theme-classic');
  document.body.classList.add(`theme-${t.base}`);
}
