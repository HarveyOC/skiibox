import type { ScreenSettings, Theme } from '@skiibox/shared';

/** Built-in themes. Copy one in the designer to change it. */
export const PRESET_THEMES: Theme[] = [
  {
    id: 'modern',
    name: 'Modern',
    base: 'modern',
    builtIn: true,
    colours: {
      background: '#16161c',
      panel: '#606080',
      panelAlt: '#121218',
      accent: '#c3b7ff',
      text: '#f4f3fa',
      muted: '#a09eb8',
      focus: '#8d7dca',
      focusText: '#ffffff',
      bar: '#121218',
      barText: '#f4f3fa',
    },
    font: "'Space Grotesk Variable', system-ui, sans-serif",
    radius: 0.9,
    backgroundImage: null,
  },
  {
    id: 'classic',
    name: 'Classic 2000s',
    base: 'classic',
    builtIn: true,
    colours: {
      background: '#9cc0ee',
      panel: '#0a2db5',
      panelAlt: '#13259a',
      accent: '#f7c600',
      text: '#ffffff',
      muted: '#93a8ff',
      focus: '#f7c600',
      focusText: '#0b1a78',
      bar: '#ffffff',
      barText: '#13237a',
    },
    font: 'Arial, Helvetica, sans-serif',
    radius: 0,
    backgroundImage: null,
  },
];

export const DEFAULT_SCREEN: ScreenSettings = {
  watermark: { corner: 'tr', size: 7, opacity: 70, showDuringIdents: false },
  overlayBumper: { enabled: false, secondsBeforeEnd: 120, showFor: 15 },
  cue: { enabled: false, secondsBeforeEnd: 10, style: 'ticker' },
  offline: { message: "We'll be back at {time}", background: 'random', textColour: '#ffffff' },
  themeId: null,
};

/** Fills colours added since a designer theme was saved, from its layout's preset. */
export function withDefaults(t: Theme): Theme {
  const base = PRESET_THEMES.find((p) => p.base === t.base) ?? PRESET_THEMES[0];
  return { ...t, colours: { ...base.colours, ...t.colours } };
}
