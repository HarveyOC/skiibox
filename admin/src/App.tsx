import { useEffect, useState } from 'react';
import { session, signOut } from './api';
import { ChannelEditor } from './pages/ChannelEditor';
import { Channels } from './pages/Channels';
import { Login } from './pages/Login';
import { Schedule } from './pages/Schedule';
import { SettingsPage } from './pages/Settings';
import { Themes } from './pages/Themes';

function useHash() {
  const [hash, setHash] = useState(location.hash.slice(1) || '/');
  useEffect(() => {
    const on = () => setHash(location.hash.slice(1) || '/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export function App() {
  const [s, setS] = useState(session());
  const route = useHash();

  if (!s) return <Login onDone={() => setS(session())} />;
  if (!s.user.isAdmin)
    return (
      <main className="narrow">
        <p>Only Jellyfin admins can manage channels.</p>
        <button onClick={signOut}>Sign out</button>
      </main>
    );

  let page;
  const m = /^\/channels\/([^/]+)(\/schedule)?$/.exec(route);
  if (route === '/settings') page = <SettingsPage />;
  else if (route === '/themes') page = <Themes />;
  else if (m && m[2]) page = <Schedule channelId={m[1]} />;
  else if (m) page = <ChannelEditor channelId={m[1] === 'new' ? null : m[1]} />;
  else page = <Channels />;

  return (
    <>
      <header>
        <strong>skiibox</strong>
        <nav>
          <a href="#/">Channels</a>
          <a href="#/themes">Themes</a>
          <a href="#/settings">Settings</a>
        </nav>
        <span className="spacer" />
        <span className="muted">{s.user.name}</span>
        <button className="link" onClick={signOut}>
          Sign out
        </button>
      </header>
      <main>{page}</main>
    </>
  );
}
