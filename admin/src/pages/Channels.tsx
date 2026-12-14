import { useEffect, useState } from 'react';
import type { Channel } from '@skiibox/shared';
import { api } from '../api';

export function Channels() {
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [error, setError] = useState('');

  const load = () =>
    api<Channel[]>('GET', '/api/admin/channels')
      .then(setChannels)
      .catch((e) => setError(e.message));
  useEffect(() => void load(), []);

  return (
    <>
      <div className="row">
        <h1>Channels</h1>
        <span className="spacer" />
        <a href="#/channels/new">
          <button>New channel</button>
        </a>
      </div>
      {error && <p className="error">{error}</p>}
      {channels?.length === 0 && <p className="muted">No channels yet.</p>}
      {channels && channels.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>No.</th>
              <th>Logo</th>
              <th>Name</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {channels.map((c) => (
              <tr key={c.id}>
                <td>{c.number}</td>
                <td>{c.logoUrl && <img className="logo" src={c.logoUrl} alt="" />}</td>
                <td>
                  <a href={`#/channels/${c.id}`}>{c.name}</a>
                </td>
                <td className="muted">{c.enabled ? 'On air' : 'Off'}</td>
                <td style={{ textAlign: 'right' }}>
                  <a href={`#/channels/${c.id}/schedule`}>Schedule</a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
