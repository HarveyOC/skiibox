import { useEffect, useState } from 'react';
import type { Channel, ScreenSettings as Screen, ThemeList } from '@skiibox/shared';
import { api } from '../api';

export const DEFAULT_SCREEN: Screen = {
  watermark: { corner: 'tr', size: 7, opacity: 70, showDuringIdents: false },
  overlayBumper: { enabled: false, secondsBeforeEnd: 120, showFor: 15 },
  cue: { enabled: false, secondsBeforeEnd: 10, style: 'ticker' },
  offline: { message: "We'll be back at {time}", background: 'random', textColour: '#ffffff' },
  themeId: null,
};

type Upload = (slot: string, file?: File) => void;

/** Watermark, next strip, cue mark, offline screen and theme for one channel. */
export function ScreenSettings({ value, onChange, channel, upload, remove, busy }: {
  value: Screen;
  onChange: (v: Screen) => void;
  channel: Channel | null;
  upload: Upload;
  remove: (slot: string) => void;
  busy: boolean;
}) {
  const [themes, setThemes] = useState<ThemeList | null>(null);
  useEffect(() => void api<ThemeList>('GET', '/api/themes').then(setThemes).catch(() => {}), []);
  const set = <K extends keyof Screen>(k: K, p: Partial<Screen[K]>) => onChange({ ...value, [k]: { ...(value[k] as object), ...p } });
  const { watermark: w, overlayBumper: o, cue: c, offline: off } = value;

  const file = (slot: keyof Channel['assets'], label: string, accept: string) =>
    channel && (
      <div className="row" style={{ gap: '0.5rem' }}>
        <span className="muted">{label}:</span>
        {channel.assets[slot] ? (
          <>
            {accept.startsWith('image') ? <img className="logo" src={channel.assets[slot]} alt="" /> : <audio src={channel.assets[slot]} controls style={{ height: 32 }} />}
            <button className="link" onClick={() => remove(slot)}>
              Remove
            </button>
          </>
        ) : (
          <span className="muted">none</span>
        )}
        <input type="file" accept={accept} disabled={busy} onChange={(e) => upload(`assets/${slot}`, e.target.files?.[0])} />
      </div>
    );

  return (
    <div className="panel" style={{ display: 'grid', gap: '1.25rem' }}>
      <div className="grid">
        <label>
          Theme
          <select value={value.themeId ?? ''} onChange={(e) => onChange({ ...value, themeId: e.target.value || null })}>
            <option value="">Default</option>
            {themes?.themes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Logo corner
          <select value={w.corner} onChange={(e) => set('watermark', { corner: e.target.value as Screen['watermark']['corner'] })}>
            <option value="tl">Top left</option>
            <option value="tr">Top right</option>
            <option value="bl">Bottom left</option>
            <option value="br">Bottom right</option>
          </select>
        </label>
        <label>
          Logo size ({w.size}% of screen height)
          <input type="range" min={3} max={20} value={w.size} onChange={(e) => set('watermark', { size: Number(e.target.value) })} />
        </label>
        <label>
          Logo opacity ({w.opacity}%)
          <input type="range" min={10} max={100} value={w.opacity} onChange={(e) => set('watermark', { opacity: Number(e.target.value) })} />
        </label>
        <label className="inline">
          <input type="checkbox" checked={w.showDuringIdents} onChange={(e) => set('watermark', { showDuringIdents: e.target.checked })} /> Show logo during idents
        </label>
      </div>

      <div className="grid">
        <label className="inline">
          <input type="checkbox" checked={o.enabled} onChange={(e) => set('overlayBumper', { enabled: e.target.checked })} /> "Next" strip near the end of programmes
        </label>
        {o.enabled && (
          <>
            <label>
              Appears (seconds before the end)
              <input type="number" min={10} max={1800} value={o.secondsBeforeEnd} onChange={(e) => set('overlayBumper', { secondsBeforeEnd: Number(e.target.value) })} />
            </label>
            <label>
              Shows for (seconds)
              <input type="number" min={5} max={120} value={o.showFor} onChange={(e) => set('overlayBumper', { showFor: Number(e.target.value) })} />
            </label>
          </>
        )}
      </div>

      <div className="grid">
        <label className="inline">
          <input type="checkbox" checked={c.enabled} onChange={(e) => set('cue', { enabled: e.target.checked })} /> Cue mark before breaks
        </label>
        {c.enabled && (
          <>
            <label>
              Shown for the last (seconds)
              <input type="number" min={3} max={120} value={c.secondsBeforeEnd} onChange={(e) => set('cue', { secondsBeforeEnd: Number(e.target.value) })} />
            </label>
            <label>
              Style
              <select value={c.style} onChange={(e) => set('cue', { style: e.target.value as Screen['cue']['style'] })}>
                <option value="ticker">Rotating ticker</option>
                <option value="image">Uploaded image</option>
              </select>
            </label>
          </>
        )}
      </div>
      {c.enabled && c.style === 'image' && file('cueImage', 'Cue image', 'image/*')}

      <div className="grid">
        <label>
          Off-air message ({'{time}'} = return time)
          <input value={off.message} onChange={(e) => set('offline', { message: e.target.value })} />
        </label>
        <label>
          Off-air background
          <span className="row" style={{ gap: '0.4rem' }}>
            <select value={off.background === 'random' ? 'random' : 'fixed'} onChange={(e) => set('offline', { background: e.target.value === 'random' ? 'random' : '#1d48b8' })}>
              <option value="random">Random colour</option>
              <option value="fixed">Fixed colour</option>
            </select>
            {off.background !== 'random' && <input type="color" value={off.background} onChange={(e) => set('offline', { background: e.target.value })} />}
          </span>
        </label>
        <label>
          Off-air text colour
          <input type="color" value={off.textColour} onChange={(e) => set('offline', { textColour: e.target.value })} />
        </label>
      </div>
      {channel ? (
        <>
          {file('offlineImage', 'Off-air image (replaces the screen)', 'image/*')}
          {file('offlineMusic', 'Off-air music', 'audio/*')}
          {file('bumperMusic', '"Coming up next" music', 'audio/*')}
        </>
      ) : (
        <p className="muted">Images and music can be added after the channel is created.</p>
      )}
    </div>
  );
}
