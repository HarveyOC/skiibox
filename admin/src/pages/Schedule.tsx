import { useEffect, useState } from 'react';
import type { Channel, ScheduleItem } from '@skiibox/shared';
import { api } from '../api';

const DAY = 24 * 60 * 60 * 1000;
const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function duration(ms: number) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.round(s / 60)} min`;
}

function startOfDay(offsetDays: number) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime() + offsetDays * DAY;
}

export function Schedule({ channelId }: { channelId: string }) {
  const [channel, setChannel] = useState<Channel | null>(null);
  const [day, setDay] = useState(0);
  const [showBreaks, setShowBreaks] = useState(false);
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Channel>('GET', `/api/admin/channels/${channelId}`).then(setChannel).catch((e) => setError(e.message));
  }, [channelId]);

  useEffect(() => {
    const from = startOfDay(day);
    const kinds = showBreaks ? '' : '&kinds=programme';
    api<ScheduleItem[]>('GET', `/api/channels/${channelId}/schedule?from=${from}&to=${from + DAY}${kinds}`)
      .then(setItems)
      .catch((e) => setError(e.message));
  }, [channelId, day, showBreaks]);

  const now = Date.now();
  return (
    <>
      <div className="row">
        <h1>
          {channel ? `${channel.number} ${channel.name}` : 'Schedule'}
        </h1>
        <span className="spacer" />
        <a href={`#/channels/${channelId}`}>Edit channel</a>
      </div>
      <div className="row" style={{ marginBottom: '1rem' }}>
        <button className="secondary" onClick={() => setDay(day - 1)}>
          ‹
        </button>
        <strong>{new Date(startOfDay(day)).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })}</strong>
        <button className="secondary" onClick={() => setDay(day + 1)}>
          ›
        </button>
        <label className="inline">
          <input type="checkbox" checked={showBreaks} onChange={(e) => setShowBreaks(e.target.checked)} /> Show breaks
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {items.length === 0 && <p className="muted">Nothing scheduled for this day.</p>}
      <table>
        <tbody>
          {items.map((i) => (
            <tr key={i.id} className={`kind-${i.kind}`} style={i.start <= now && i.end > now ? { background: '#24324d' } : undefined}>
              <td style={{ width: '6rem' }}>{time(i.start)}</td>
              <td>
                {i.kind === 'programme' ? (
                  <>
                    {i.seriesName ? <strong>{i.seriesName} </strong> : null}
                    {i.season != null && i.episode != null && i.seriesName ? `S${i.season}E${i.episode} · ` : ''}
                    {i.title}
                    {i.part?.offsetMs ? <span className="muted"> (continued)</span> : null}
                  </>
                ) : (
                  `${i.kind[0].toUpperCase()}${i.kind.slice(1)}${i.title && i.kind !== 'standby' && i.kind !== 'bumper' ? `: ${i.title}` : ''}`
                )}
              </td>
              <td className="muted" style={{ width: '5rem', textAlign: 'right' }}>
                {duration(i.end - i.start)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
