import { useEffect, useState } from 'react';
import type { LibraryItem, Settings } from '@skiibox/shared';
import { api } from '../api';

export function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [views, setViews] = useState<LibraryItem[]>([]);
  const [status, setStatus] = useState('');

  useEffect(() => {
    api<Settings>('GET', '/api/settings').then(setSettings).catch((e) => setStatus(e.message));
    api<LibraryItem[]>('GET', '/api/library/views').then(setViews).catch((e) => setStatus(e.message));
  }, []);

  if (!settings) return <p className="muted">{status || 'Loading…'}</p>;

  return (
    <>
      <h1>Settings</h1>
      <div className="panel" style={{ display: 'grid', gap: '1rem', maxWidth: 480 }}>
        <label>
          Ads library
          <select
            value={settings.adsLibraryId ?? ''}
            onChange={(e) => setSettings({ ...settings, adsLibraryId: e.target.value || null })}
          >
            <option value="">None</option>
            {views.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <p className="muted" style={{ margin: 0 }}>
          Ad categories are Jellyfin tags on the items in this library, for example Kids and Adult.
        </p>
        <label>
          Build schedules ahead
          <select
            value={settings.buildDays}
            onChange={(e) => setSettings({ ...settings, buildDays: Number(e.target.value) as Settings['buildDays'] })}
          >
            <option value={7}>7 days</option>
            <option value={14}>14 days</option>
            <option value={30}>30 days</option>
          </select>
        </label>
        <div>
          <div className="muted" style={{ fontSize: '0.85rem', marginBottom: '0.3rem' }}>
            Channel categories (in guide order)
          </div>
          {settings.categories.map((c, i) => (
            <div key={i} className="row" style={{ gap: '0.4rem', marginBottom: '0.3rem' }}>
              <input value={c} onChange={(e) => setSettings({ ...settings, categories: settings.categories.map((x, j) => (j === i ? e.target.value : x)) })} />
              <button
                className="link"
                disabled={i === 0}
                onClick={() => {
                  const a = [...settings.categories];
                  [a[i - 1], a[i]] = [a[i], a[i - 1]];
                  setSettings({ ...settings, categories: a });
                }}
              >
                ↑
              </button>
              <button className="link" onClick={() => setSettings({ ...settings, categories: settings.categories.filter((_, j) => j !== i) })}>
                ✕
              </button>
            </div>
          ))}
          <button className="secondary" onClick={() => setSettings({ ...settings, categories: [...settings.categories, ''] })}>
            Add category
          </button>
        </div>
        <div className="row">
          <button
            onClick={async () => {
              try {
                await api('PUT', '/api/settings', settings);
                setStatus('Saved.');
              } catch (e) {
                setStatus((e as Error).message);
              }
            }}
          >
            Save
          </button>
          <span className="muted">{status}</span>
        </div>
      </div>
    </>
  );
}
