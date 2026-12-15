import type { ScreenSettings, Theme } from '@skiibox/shared';

/** Built-in themes. Copy one in the designer to change it. */
export const PRESET_THEMES: Theme[] = [
  {
    id: 'modern',
    name: 'Modern',
    base: 'modern',
    builtIn: true,
    colours: {
      background: '#060a16',
      panel: '#18223d',
      panelAlt: '#121a30',
      accent: '#8ab4ff',
      text: '#eeeeee',
      muted: '#aaaabb',
      focus: '#2563eb',
      focusText: '#ffffff',
    },
    font: 'system-ui, sans-serif',
    radius: 0.4,
    backgroundImage: null,
  },
  {
    id: 'classic',
    name: 'Classic 2000s',
    base: 'classic',
    builtIn: true,
    colours: {
      background: '#001a5e',
      panel: '#1d48b8',
      panelAlt: '#0f2f86',
      accent: '#ffd200',
      text: '#ffffff',
      muted: '#b9c8f2',
      focus: '#ffd200',
      focusText: '#001a5e',
    },
    font: 'Tahoma, Verdana, sans-serif',
    radius: 0.25,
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
