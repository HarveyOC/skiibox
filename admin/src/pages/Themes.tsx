import { useEffect, useRef, useState } from 'react';
import type { Settings, Theme, ThemeList } from '@skiibox/shared';
import { api, upload } from '../api';
import { uid } from '../time';

const COLOURS: [keyof Theme['colours'], string][] = [
  ['background', 'Background'],
  ['panel', 'Panels'],
  ['panelAlt', 'Panels (dark)'],
  ['accent', 'Accent'],
  ['text', 'Text'],
  ['muted', 'Faded text'],
  ['focus', 'Highlight'],
  ['focusText', 'Highlight text'],
  ['bar', 'Bars (classic)'],
  ['barText', 'Bar text (classic)'],
];

/** Fonts that TVs are likely to have. */
const FONTS = [
  ["'Space Grotesk Variable', system-ui, sans-serif", 'Space Grotesk'],
  ['system-ui, sans-serif', 'System'],
  ['Tahoma, Verdana, sans-serif', 'Tahoma'],
  ['Verdana, sans-serif', 'Verdana'],
  ['Arial, Helvetica, sans-serif', 'Arial'],
  ['"Trebuchet MS", sans-serif', 'Trebuchet'],
  ['Georgia, serif', 'Georgia'],
  ['"Courier New", monospace', 'Courier'],
];

/** Theme designer: copy a preset, change its colours, font, panel shape and background, preview it live. */
export function Themes() {
  const [list, setList] = useState<ThemeList | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Theme | null>(null);
  const [status, setStatus] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);

  const load = () =>
    Promise.all([api<ThemeList>('GET', '/api/themes'), api<Settings>('GET', '/api/settings')])
      .then(([l, s]) => {
        setList(l);
        setSettings(s);
        setDraft((d) => d ?? l.themes.find((t) => t.id === l.defaultThemeId) ?? l.themes[0]);
      })
      .catch((e) => setStatus(e.message));
  useEffect(() => void load(), []);

  const preview = () => void (draft && frame.current?.contentWindow?.postMessage({ type: 'skiibox-theme', theme: draft }, location.origin));
  useEffect(preview, [draft]);

  if (!list || !settings || !draft) return <p className="muted">{status || 'Loading…'}</p>;
  const custom = !draft.builtIn;
  const set = (p: Partial<Theme>) => setDraft({ ...draft, ...p });

  const save = async (s: Settings) => {
    try {
      setSettings(await api<Settings>('PUT', '/api/settings', s));
      setStatus('Saved.');
      await load();
    } catch (e) {
      setStatus((e as Error).message);
    }
  };
  const saveDraft = () => {
    const others = settings.themes.filter((t) => t.id !== draft.id);
    void save({ ...settings, themes: [...others, draft] });
  };

  return (
    <>
      <h1>Themes</h1>
      <div className="cols" style={{ gridTemplateColumns: '1fr 1.4fr' }}>
        <div>
          <div className="panel">
            <table>
              <tbody>
                {list.themes.map((t) => (
                  <tr key={t.id} style={t.id === draft.id ? { background: '#24324d' } : undefined}>
                    <td>
                      <button className="link" onClick={() => setDraft(t)}>
                        {t.name}
                      </button>
                      {t.builtIn && <span className="muted"> (preset)</span>}
                      {t.id === list.defaultThemeId && <span className="muted"> · default</span>}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {t.id !== list.defaultThemeId && (
                        <button className="link" onClick={() => save({ ...settings, defaultThemeId: t.id })}>
                          Make default
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="secondary" style={{ marginTop: '0.75rem' }} onClick={() => setDraft({ ...draft, id: uid(), name: `${draft.name} copy`, builtIn: undefined })}>
              Copy this theme
            </button>
          </div>

          <div className="panel" style={{ marginTop: '1rem', display: 'grid', gap: '0.75rem' }}>
            {!custom && <p className="muted" style={{ margin: 0 }}>Presets can't be changed. Copy one to make your own.</p>}
            <fieldset disabled={!custom} style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: '0.75rem' }}>
              <div className="grid">
                <label>
                  Name
                  <input value={draft.name} onChange={(e) => set({ name: e.target.value })} />
                </label>
                <label>
                  Layout
                  <select value={draft.base} onChange={(e) => set({ base: e.target.value as Theme['base'] })}>
                    <option value="modern">Modern</option>
                    <option value="classic">Classic 2000s</option>
                  </select>
                </label>
                <label>
                  Font
                  <select value={draft.font} onChange={(e) => set({ font: e.target.value })}>
                    {FONTS.map(([v, n]) => (
                      <option key={v} value={v}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Panel corners ({draft.radius.toFixed(2)})
                  <input type="range" min={0} max={2} step={0.05} value={draft.radius} onChange={(e) => set({ radius: Number(e.target.value) })} />
                </label>
              </div>
              <div className="grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                {COLOURS.map(([k, n]) => (
                  <label key={k}>
                    {n}
                    <input type="color" value={draft.colours[k]} onChange={(e) => set({ colours: { ...draft.colours, [k]: e.target.value } })} />
                  </label>
                ))}
              </div>
              <div className="row">
                <span className="muted">Background image:</span>
                {draft.backgroundImage ? (
                  <>
                    <img className="logo" src={draft.backgroundImage} alt="" />
                    <button className="link" onClick={() => set({ backgroundImage: null })}>
                      Remove
                    </button>
                  </>
                ) : (
                  <span className="muted">none</span>
                )}
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) set({ backgroundImage: (await upload<{ url: string }>('/api/admin/uploads/image', f)).url });
                  }}
                />
              </div>
            </fieldset>
            <div className="row">
              {custom && <button onClick={saveDraft}>Save theme</button>}
              {custom && settings.themes.some((t) => t.id === draft.id) && (
                <button
                  className="danger"
                  onClick={async () => {
                    if (!confirm(`Delete ${draft.name}?`)) return;
                    await save({
                      ...settings,
                      themes: settings.themes.filter((t) => t.id !== draft.id),
                      defaultThemeId: settings.defaultThemeId === draft.id ? 'modern' : settings.defaultThemeId,
                    });
                    setDraft(list.themes[0]);
                  }}
                >
                  Delete
                </button>
              )}
              <span className="muted">{status}</span>
            </div>
          </div>
        </div>
        <div>
          <iframe ref={frame} title="Preview" src="/watch/tv.html?preview" onLoad={() => setTimeout(preview, 1500)} style={{ width: '100%', aspectRatio: '16 / 9', border: '1px solid var(--line)', borderRadius: 8, background: '#000' }} />
          <p className="muted" style={{ fontSize: '0.85rem' }}>
            Live preview of the TV guide. Channels can pick a theme in their On screen settings.
          </p>
        </div>
      </div>
    </>
  );
}
