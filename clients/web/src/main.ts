import type { ChannelSummary, NowPlaying, ThemeList, UserPrefs } from '@skiibox/shared';
import { api, login, session, signOut, type Session } from './api';
import { ChannelPlayer, label } from './player';
import { applyTheme } from './theme';
import { Timeline } from './timeline';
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
  const panel = h('div', { className: 'prefs', hidden: true });
  const settingsBtn = h('button', { className: 'link', onclick: () => (panel.hidden = !panel.hidden) }, 'Settings');
  root.replaceChildren(
    h('header', {}, h('strong', {}, 'skiibox'), h('span', { className: 'spacer' }), s.user.name, ' ', settingsBtn, ' ', h('button', { className: 'link', onclick: signOut }, 'Sign out')),
    panel,
    list,
  );
  try {
    const [channels, cfg, themes, prefs] = await Promise.all([
      api<ChannelSummary[]>('GET', '/api/channels'),
      api<{ jellyfinUrl: string }>('GET', '/api/client-config', undefined, false),
      api<ThemeList>('GET', '/api/themes'),
      api<UserPrefs>('GET', '/api/me/prefs'),
    ]);
    renderPrefs(panel, prefs, themes);
    if (!channels.length) return list.replaceChildren('No channels yet. Add some in the admin page.');
    list.replaceChildren(
      ...channels.map((c) => {
        const b = h('button', { className: 'channel' }, h('span', { className: 'num' }, String(c.number)));
        if (c.logoUrl) b.append(h('img', { src: c.logoUrl, alt: '' }));
        b.append(h('span', {}, c.name));
        b.onclick = () => {
          const byId = (id: string | null) => themes.themes.find((x) => x.id === id);
          applyTheme(byId(prefs.themeId) ?? byId(themes.defaultThemeId) ?? themes.themes[0]);
          watch(s, cfg.jellyfinUrl, c, prefs);
        };
        return b;
      }),
    );
  } catch (ex) {
    list.replaceChildren((ex as Error).message);
  }
}

/** The viewer's own settings, saved as they change. */
function renderPrefs(panel: HTMLElement, prefs: UserPrefs, themes: ThemeList) {
  const save = () => void api('PUT', '/api/me/prefs', prefs).catch(() => {});
  const flag = (k: 'watermark' | 'cueMarks' | 'pauseIcon' | 'skipAds' | 'skipBumpers', text: string) => {
    const box = h('input', { type: 'checkbox', checked: prefs[k] });
    box.onchange = () => {
      prefs[k] = box.checked;
      save();
    };
    return h('label', {}, box, ' ', text);
  };
  const theme = h('select', {}, h('option', { value: '' }, 'Default'), ...themes.themes.map((t) => h('option', { value: t.id, selected: t.id === prefs.themeId }, t.name)));
  theme.onchange = () => {
    prefs.themeId = theme.value || null;
    save();
  };
  panel.replaceChildren(
    h('label', {}, 'Theme ', theme),
    flag('watermark', 'Channel logo'),
    flag('cueMarks', 'Cue marks'),
    flag('pauseIcon', 'Pause icon'),
    flag('skipAds', 'Skip ads'),
    flag('skipBumpers', 'Skip "coming up next"'),
    h('p', {}, 'Skipping puts you ahead of the channel until you change channel. Space pauses, and the left and right arrows rewind and fast forward.'),
  );
}

function watch(s: Session, jellyfinUrl: string, channel: ChannelSummary, prefs: UserPrefs) {
  const player = new ChannelPlayer({ api: (p) => api('GET', p), jellyfinUrl, token: s.token, userId: s.user.id, transcodeFallback: true });
  player.setPrefs(prefs);
  const timeline = new Timeline(player, (p) => api('GET', p));
  const info = h('div', { className: 'info' }, `${channel.number}  ${channel.name}`);
  const back = h('button', { className: 'back' }, '← Channels');
  root.replaceChildren(player.el, info, timeline.el, back);
  const close = () => {
    timeline.close();
    player.stop();
    document.removeEventListener('keydown', onKey);
    void showChannels(s);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
    else if (e.key === ' ' || e.key === 'k') {
      e.preventDefault();
      timeline.toggle();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      timeline.move(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };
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
