import type { ChannelSummary, NowPlaying } from '@skiibox/shared';
import { api, login, session, signOut, type Session } from './api';
import { ChannelPlayer, label } from './player';
import './style.css';

const root = document.getElementById('root')!;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const el: HTMLElementTagNameMap[K] = Object.assign(document.createElement(tag), props);
  el.append(...kids);
  return el;
}

function showLogin() {
  const user = h('input', { placeholder: 'Jellyfin username', autofocus: true });
  const pass = h('input', { type: 'password', placeholder: 'Password' });
  const err = h('div', { className: 'error' });
  const form = h('form', { className: 'login' }, h('h1', {}, 'skiibox'), user, pass, err, h('button', {}, 'Sign in'));
  form.onsubmit = async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      showChannels(await login(user.value, pass.value));
    } catch (ex) {
      err.textContent = (ex as Error).message;
    }
  };
  root.replaceChildren(form);
}

async function showChannels(s: Session) {
  const list = h('div', { className: 'channels' }, 'Loading…');
  root.replaceChildren(
    h('header', {}, h('strong', {}, 'skiibox'), h('span', { className: 'spacer' }), s.user.name, ' ', h('button', { className: 'link', onclick: signOut }, 'Sign out')),
    list,
  );
  try {
    const [channels, cfg] = await Promise.all([
      api<ChannelSummary[]>('GET', '/api/channels'),
      api<{ jellyfinUrl: string }>('GET', '/api/client-config', undefined, false),
    ]);
    if (!channels.length) return list.replaceChildren('No channels yet. Add some in the admin page.');
    list.replaceChildren(
      ...channels.map((c) => {
        const b = h('button', { className: 'channel' }, h('span', { className: 'num' }, String(c.number)));
        if (c.logoUrl) b.append(h('img', { src: c.logoUrl, alt: '' }));
        b.append(h('span', {}, c.name));
        b.onclick = () => watch(s, cfg.jellyfinUrl, c);
        return b;
      }),
    );
  } catch (ex) {
    list.replaceChildren((ex as Error).message);
  }
}

function watch(s: Session, jellyfinUrl: string, channel: ChannelSummary) {
  const player = new ChannelPlayer({ api: (p) => api('GET', p), jellyfinUrl, token: s.token, userId: s.user.id, transcodeFallback: true });
  const info = h('div', { className: 'info' }, `${channel.number}  ${channel.name}`);
  const back = h('button', { className: 'back' }, '← Channels');
  root.replaceChildren(player.el, info, back);
  const close = () => {
    player.stop();
    document.removeEventListener('keydown', onKey);
    void showChannels(s);
  };
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
  back.onclick = close;
  document.addEventListener('keydown', onKey);
  void player.tune(channel);
  // Show what's on for a few seconds after tuning.
  void api<NowPlaying>('GET', `/api/channels/${channel.id}/now`)
    .then((np) => np.item && info.append(h('div', {}, label(np.item))))
    .catch(() => {});
  setTimeout(() => (info.hidden = true), 5000);
}

const s = session();
if (s) void showChannels(s);
else showLogin();
