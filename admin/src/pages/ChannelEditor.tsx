import { useEffect, useState } from 'react';
import type { Channel, ChannelConfig, Settings, SortMode } from '@skiibox/shared';
import { api, upload } from '../api';
import { ContentPicker } from '../components/ContentPicker';
import { Marathons } from '../components/Marathons';
import { TimeSlots } from '../components/TimeSlots';
import { DEFAULT_SCREEN, ScreenSettings } from '../components/ScreenSettings';
import { WeekGrid } from '../components/WeekGrid';
import { hhmm, toMin } from '../time';
import { ImageSlot } from '../components/ImageSlot';
import { NumberInput } from '../components/NumberInput';

const SORT_MODES: { id: SortMode; label: string }[] = [
  { id: 'random', label: 'Random' },
  { id: 'cyclic', label: 'Cyclic (random show, episodes in order)' },
  { id: 'blockShuffle', label: 'Block shuffle (N in a row, random episodes)' },
  { id: 'blockCyclic', label: 'Block cyclic (N in a row, in order)' },
  { id: 'marathonShuffle', label: 'Marathon shuffle (whole show, random order)' },
  { id: 'marathonCyclic', label: 'Marathon cyclic (whole show, in order)' },
  { id: 'roundRobinShuffle', label: 'Round robin shuffle' },
  { id: 'roundRobinCyclic', label: 'Round robin cyclic' },
  { id: 'playlist', label: 'Playlist order' },
];
const IN_ORDER = new Set<SortMode>(['cyclic', 'blockCyclic', 'marathonCyclic', 'roundRobinCyclic']);
const CYCLIC = IN_ORDER;

const blank = (): ChannelConfig => ({
  number: 1,
  name: '',
  enabled: true,
  kind: 'tv',
  category: null,
  radioDisplay: 'visualiser',
  autoCollectionId: null,
  hours: null,
  timeSlots: [],
  marathons: [],
  blocks: [],
  // New channels: "next" strip on, cue mark for the last 60 seconds before a break.
  screen: { ...DEFAULT_SCREEN, overlayBumper: { ...DEFAULT_SCREEN.overlayBumper, enabled: true }, cue: { ...DEFAULT_SCREEN.cue, enabled: true, secondsBeforeEnd: 60 } },
  sortMode: 'random',
  blockSize: 2,
  episodeStart: 'first',
  includeSpecials: false,
  balance: 'off',
  maxMoviesPerDay: null,
  alternate: { enabled: false, shows: 2, films: 2 },
  content: [],
  breaks: { enabled: true, alignment: 5, adsPerBreak: 3, adCategories: [], identPosition: 'both', bumperSeconds: 45, bumperMinSeconds: 15, minGap: { mode: 'minutes', minutes: 45, programmes: 2 }, filmBreaks: 1 },
});

export function ChannelEditor({ channelId }: { channelId: string | null }) {
  const [cfg, setCfg] = useState<ChannelConfig | null>(channelId ? null : blank());
  const [channel, setChannel] = useState<Channel | null>(null);
  const [categories, setCategories] = useState<{ name: string; count: number }[]>([]);
  const [collections, setCollections] = useState<{ id: string; name: string }[]>([]);
  const [channelCategories, setChannelCategories] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ name: string; count: number }[]>('GET', '/api/ads/categories').then(setCategories).catch(() => {});
    api<{ id: string; name: string }[]>('GET', '/api/library/collections').then(setCollections).catch(() => {});
    api<Settings>('GET', '/api/settings').then((s) => setChannelCategories(s.categories)).catch(() => {});
    if (channelId)
      api<Channel>('GET', `/api/admin/channels/${channelId}`)
        .then((c) => {
          setChannel(c);
          const { id, logoUrl, idents, assets, ...rest } = c;
          setCfg(rest);
        })
        .catch((e) => setStatus(e.message));
    else
      api<Channel[]>('GET', '/api/admin/channels').then((cs) =>
        setCfg((c) => c && { ...c, number: cs.reduce((m, x) => Math.max(m, x.number), 0) + 1 }),
      );
  }, [channelId]);

  if (!cfg) return <p className="muted">{status || 'Loading…'}</p>;
  const set = (patch: Partial<ChannelConfig>) => setCfg({ ...cfg, ...patch });
  const setBreaks = (patch: Partial<ChannelConfig['breaks']>) => set({ breaks: { ...cfg.breaks, ...patch } });
  const gap = cfg.breaks.minGap ?? { mode: 'off', minutes: 30, programmes: 2 };

  const save = async () => {
    setBusy(true);
    setStatus('');
    try {
      if (channelId) {
        setChannel(await api<Channel>('PUT', `/api/admin/channels/${channelId}`, cfg));
        setStatus('Saved. The schedule is rebuilding from the next programme.');
      } else {
        const c = await api<Channel>('POST', '/api/admin/channels', cfg);
        location.hash = `/channels/${c.id}`;
      }
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const removeLogo = async () => {
    if (channelId) setChannel(await api<Channel>('DELETE', `/api/admin/channels/${channelId}/logo`));
  };

  const removeAsset = async (slot: string) => {
    if (channelId) setChannel(await api<Channel>('DELETE', `/api/admin/channels/${channelId}/assets/${slot}`));
  };

  const doUpload = async (kind: string, file?: File) => {
    if (!file || !channelId) return;
    setBusy(true);
    setStatus('Uploading…');
    try {
      setChannel(await upload<Channel>(`/api/admin/channels/${channelId}/${kind}`, file));
      setStatus('Uploaded.');
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="row">
        <h1>{channelId ? `Edit ${channel?.name ?? ''}` : 'New channel'}</h1>
        <span className="spacer" />
        {channelId && <a href={`#/channels/${channelId}/schedule`}>Schedule</a>}
      </div>

      <div className="panel grid">
        <label>
          Number
          <NumberInput min={1} max={9999} value={cfg.number} onChange={(v) => set({ number: v })} />
        </label>
        <label>
          Name
          <input value={cfg.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label>
          Category
          <select value={cfg.category ?? ''} onChange={(e) => set({ category: e.target.value || null })}>
            <option value="">None</option>
            {[...new Set([...channelCategories, ...(cfg.category ? [cfg.category] : [])])].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select value={cfg.kind} onChange={(e) => set({ kind: e.target.value as ChannelConfig['kind'] })}>
            <option value="tv">TV</option>
            <option value="radio">Radio</option>
          </select>
        </label>
        {cfg.kind === 'radio' && (
          <label>
            Radio screen
            <select value={cfg.radioDisplay} onChange={(e) => set({ radioDisplay: e.target.value as ChannelConfig['radioDisplay'] })}>
              <option value="visualiser">Visualiser</option>
              <option value="image">Fixed image</option>
            </select>
          </label>
        )}
        <label className="inline">
          <input type="checkbox" checked={cfg.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> On air
        </label>
      </div>

      <h2>Content</h2>
      <div className="panel grid" style={{ marginBottom: '0.75rem' }}>
        <label>
          Source
          <select
            value={cfg.autoCollectionId ?? ''}
            onChange={(e) => set({ autoCollectionId: e.target.value || null, ...(e.target.value && !cfg.name ? { name: collections.find((c) => c.id === e.target.value)?.name ?? '' } : {}) })}
          >
            <option value="">Picked by hand</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                Follow collection: {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {cfg.autoCollectionId ? (
        <p className="muted">This channel plays everything in the collection and keeps up as it changes.</p>
      ) : (
        <ContentPicker value={cfg.content} onChange={(content) => set({ content })} options />
      )}

      <h2>Scheduling</h2>
      <div className="panel grid">
        <label>
          Sort mode
          <select value={cfg.sortMode} onChange={(e) => set({ sortMode: e.target.value as SortMode })}>
            {SORT_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        {(cfg.sortMode === 'blockShuffle' || cfg.sortMode === 'blockCyclic') && (
          <label>
            Episodes in a row
            <NumberInput min={2} max={1000} value={cfg.blockSize} onChange={(v) => set({ blockSize: v })} />
          </label>
        )}
        {IN_ORDER.has(cfg.sortMode) && (
          <label>
            New shows start at
            <select value={cfg.episodeStart} onChange={(e) => set({ episodeStart: e.target.value as 'first' | 'random' })}>
              <option value="first">Episode 1</option>
              <option value="random">A random episode</option>
            </select>
          </label>
        )}
        <label>
          Balance
          <select value={cfg.balance} disabled={CYCLIC.has(cfg.sortMode)} onChange={(e) => set({ balance: e.target.value as ChannelConfig['balance'] })}>
            <option value="off">Off</option>
            <option value="count">By episode count</option>
            <option value="runtime">By total runtime</option>
          </select>
        </label>
        <label>
          Max movies per day (blank = no limit)
          <NumberInput optional min={0} max={100} value={cfg.maxMoviesPerDay} onChange={(v) => set({ maxMoviesPerDay: v })} />
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={!!cfg.alternate?.enabled}
            onChange={(e) => set({ alternate: { shows: 2, films: 2, ...cfg.alternate, enabled: e.target.checked } })}
          />{' '}
          Alternate shows and films
        </label>
        {cfg.alternate?.enabled && (
          <>
            <label>
              Shows in a row
              <NumberInput min={1} max={50} value={cfg.alternate.shows} onChange={(v) => set({ alternate: { ...cfg.alternate!, shows: v } })} />
            </label>
            <label>
              Films in a row (random)
              <NumberInput min={1} max={50} value={cfg.alternate.films} onChange={(v) => set({ alternate: { ...cfg.alternate!, films: v } })} />
            </label>
          </>
        )}
        <label className="inline">
          <input type="checkbox" checked={cfg.includeSpecials} onChange={(e) => set({ includeSpecials: e.target.checked })} /> Include specials (season 0)
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={!!cfg.hours}
            onChange={(e) => set({ hours: e.target.checked ? { start: 6 * 60, end: 0 } : null })}
          />{' '}
          Only on air between
        </label>
        {cfg.hours && (
          <span className="row" style={{ gap: '0.4rem' }}>
            <input type="time" step={900} value={hhmm(cfg.hours.start)} onChange={(e) => set({ hours: { ...cfg.hours!, start: toMin(e.target.value) } })} />
            and
            <input type="time" step={900} value={hhmm(cfg.hours.end)} onChange={(e) => set({ hours: { ...cfg.hours!, end: toMin(e.target.value) } })} />
          </span>
        )}
      </div>

      <h2>Time slots</h2>
      <TimeSlots value={cfg.timeSlots} onChange={(timeSlots) => set({ timeSlots })} />

      <h2>Marathons</h2>
      <Marathons value={cfg.marathons} onChange={(marathons) => set({ marathons })} />

      <h2>Weekly blocks</h2>
      <WeekGrid value={cfg.blocks} onChange={(blocks) => set({ blocks })} />

      <h2>Breaks</h2>
      <div className="panel grid">
        <label className="inline">
          <input type="checkbox" checked={cfg.breaks.enabled} onChange={(e) => setBreaks({ enabled: e.target.checked })} /> Ad breaks
        </label>
        {cfg.breaks.enabled && (
          <>
            <label>
              Next programme starts on
              <select value={cfg.breaks.alignment} onChange={(e) => setBreaks({ alignment: Number(e.target.value) as ChannelConfig['breaks']['alignment'] })}>
                <option value={60}>The hour (:00)</option>
                <option value={30}>The half hour (:00, :30)</option>
                <option value={15}>The quarter hour (:00, :15, :30, :45)</option>
                <option value={5}>Every 5 minutes (:00, :05, :10…)</option>
                <option value={0}>No alignment</option>
              </select>
            </label>
            {cfg.breaks.alignment === 0 && (
              <label>
                Ads per break
                <NumberInput min={1} max={10} value={cfg.breaks.adsPerBreak} onChange={(v) => setBreaks({ adsPerBreak: v })} />
              </label>
            )}
            <label>
              Idents
              <select value={cfg.breaks.identPosition} onChange={(e) => setBreaks({ identPosition: e.target.value as ChannelConfig['breaks']['identPosition'] })}>
                <option value="none">None</option>
                <option value="start">Start of break</option>
                <option value="end">End of break</option>
                <option value="both">Both</option>
              </select>
            </label>
            <label>
              Longest "coming up next" bumper (seconds, 0 = off)
              <NumberInput zeroOff min={10} max={100} value={cfg.breaks.bumperSeconds} onChange={(v) => setBreaks({ bumperSeconds: v })} />
            </label>
            <label>
              {cfg.breaks.alignment ? 'Shortest bumper (seconds)' : 'Shortest bumper (seconds, used with timed starts)'}
              <NumberInput
                min={0}
                max={100}
                value={cfg.breaks.bumperMinSeconds ?? 0}
                onChange={(v) => setBreaks({ bumperMinSeconds: v })}
                warning={(cfg.breaks.bumperMinSeconds ?? 0) > cfg.breaks.bumperSeconds ? 'Longer than the longest bumper' : null}
              />
            </label>
            <label>
              Minimum between ad breaks
              <select value={gap.mode} onChange={(e) => setBreaks({ minGap: { ...gap, mode: e.target.value as typeof gap.mode } })}>
                <option value="off">None (break after every programme)</option>
                <option value="minutes">Minutes of programmes</option>
                <option value="programmes">Number of programmes</option>
                <option value="both">Both</option>
              </select>
            </label>
            {(gap.mode === 'minutes' || gap.mode === 'both') && (
              <label>
                At least this many minutes of programmes
                <NumberInput min={1} max={600} value={gap.minutes} onChange={(v) => setBreaks({ minGap: { ...gap, minutes: v } })} />
              </label>
            )}
            {(gap.mode === 'programmes' || gap.mode === 'both') && (
              <label>
                At least this many programmes
                <NumberInput min={1} max={50} value={gap.programmes} onChange={(v) => setBreaks({ minGap: { ...gap, programmes: v } })} />
              </label>
            )}
            {gap.mode !== 'off' && <div className="muted">Until then, the next programme starts straight away, with no idents or bumper.</div>}
            <label>
              Ad breaks during each film (0 = off)
              <NumberInput min={0} max={10} value={cfg.breaks.filmBreaks ?? 0} onChange={(v) => setBreaks({ filmBreaks: v })} />
            </label>
            {!!cfg.breaks.filmBreaks && (
              <div className="muted">
                Spaced evenly, each at the nearest chapter. Films without chapters play straight through. The start times above also apply when the film resumes.
              </div>
            )}
            <div>
              <div className="muted" style={{ fontSize: '0.85rem', marginBottom: '0.3rem' }}>
                Ad categories
              </div>
              {categories.length === 0 && <div className="muted">No tagged ads found. Set the ads library in Settings.</div>}
              {categories.map((c) => (
                <label key={c.name} className="inline">
                  <input
                    type="checkbox"
                    checked={cfg.breaks.adCategories.includes(c.name)}
                    onChange={(e) =>
                      setBreaks({
                        adCategories: e.target.checked ? [...cfg.breaks.adCategories, c.name] : cfg.breaks.adCategories.filter((x) => x !== c.name),
                      })
                    }
                  />{' '}
                  {c.name} <span className="muted">({c.count})</span>
                </label>
              ))}
            </div>
          </>
        )}
      </div>

      <h2>On screen</h2>
      <ScreenSettings value={cfg.screen} onChange={(screen) => set({ screen })} channel={channel} upload={doUpload} remove={removeAsset} busy={busy} />

      {channel && (
        <>
          <h2>Logos</h2>
          <div className="panel image-slots">
            <ImageSlot
              title="Channel logo"
              help="Shown in the guide and the banner. Also used on screen unless you add an overlay logo."
              url={channel.logoUrl}
              empty="No logo"
              busy={busy}
              onUpload={(f) => doUpload('logo', f)}
              onRemove={() => void removeLogo()}
            />
            <ImageSlot
              title="Overlay logo"
              help="The watermark shown over programmes. Leave empty to use the channel logo."
              url={channel.assets.overlayLogo}
              empty="Uses the channel logo"
              busy={busy}
              onUpload={(f) => doUpload('assets/overlayLogo', f)}
              onRemove={() => void removeAsset('overlayLogo')}
            />
            {cfg.kind === 'radio' && (
              <ImageSlot
                title="Radio image"
                help="Shown while music plays. Leave empty to use the channel logo."
                url={channel.assets.radioImage}
                empty="Uses the channel logo"
                busy={busy}
                onUpload={(f) => doUpload('assets/radioImage', f)}
                onRemove={() => void removeAsset('radioImage')}
              />
            )}
          </div>

          <h2>Idents</h2>
          <div className="panel image-slot">
            <span className="muted">Short videos played in breaks, picked at random.</span>
            {channel.idents.length ? (
              <table>
                <tbody>
                  {channel.idents.map((i) => (
                    <tr key={i.id}>
                      <td>{i.name}</td>
                      <td className="muted">{(i.durationMs / 1000).toFixed(1)}s</td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={async () => setChannel(await api<Channel>('DELETE', `/api/admin/channels/${channel.id}/idents/${i.id}`))}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <span className="muted">No idents yet.</span>
            )}
            <div className="row">
              <label className={'button' + (busy ? ' disabled' : '')}>
                Add ident
                <input
                  type="file"
                  accept="video/*"
                  disabled={busy}
                  hidden
                  onChange={(e) => {
                    void doUpload('idents', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>
        </>
      )}

      <div className="row" style={{ marginTop: '1.5rem' }}>
        <button onClick={save} disabled={busy}>
          {channelId ? 'Save' : 'Create channel'}
        </button>
        {channelId && (
          <button
            className="danger"
            disabled={busy}
            onClick={async () => {
              if (!confirm(`Delete channel ${cfg.number} ${cfg.name}?`)) return;
              await api('DELETE', `/api/admin/channels/${channelId}`);
              location.hash = '/';
            }}
          >
            Delete
          </button>
        )}
        <span className="muted">{status}</span>
      </div>
      {!channelId && <p className="muted">Logo and idents can be added after the channel is created.</p>}
    </>
  );
}
