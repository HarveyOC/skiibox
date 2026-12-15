// TV interface (webOS first): full-screen live channel, remote-key navigation, guide.
// Served by skiibox at /watch/tv.html and loaded by the webOS launcher app.
import type { ChannelSummary, NowPlaying, ScheduleItem, Theme, ThemeList, UserPrefs } from '@skiibox/shared';
import { api, login, session, signOut, type Session } from '../api';
import { ChannelPlayer, label } from '../player';
import { applyTheme } from '../theme';
import { Guide } from './guide';
import { keyOf, type Key } from './keys';
import { PhoneRemote } from './remote';
import { clock, h } from './util';
import '../style.css';
import './tv.css';

const root = document.getElementById('root')!;
/** Opened by the admin theme designer in a frame: shows the guide and takes themes by message. */
const PREVIEW = new URLSearchParams(location.search).has('preview');
const LAST_CHANNEL = 'skiibox.tv.lastChannel';
let keyHandler: ((key: Key, digit?: number) => void) | null = null;

document.addEventListener('keydown', (e) => {
  const k = keyOf(e);
  if (!k || !keyHandler) return;
  // Leave typing keys alone in text fields.
  const typing = document.activeElement instanceof HTMLInputElement;
  if (typing && !(k.key === 'up' || k.key === 'down' || k.key === 'ok' || (k.key === 'back' && e.keyCode !== 8))) return;
  e.preventDefault();
  keyHandler(k.key, k.digit);
});

function exitApp() {
  window.close();
}

// ---- Sign-in ----

function showLogin() {
  const user = h('input', { placeholder: 'Jellyfin username' });
  const pass = h('input', { type: 'password', placeholder: 'Password' });
  const btn = h('button', {}, 'Sign in');
  const err = h('div', { className: 'error' });
  const fields: HTMLElement[] = [user, pass, btn];
  const submit = async () => {
    err.textContent = '';
    btn.disabled = true;
    try {
      void showLive(await login(user.value, pass.value));
    } catch (ex) {
      err.textContent = (ex as Error).message;
      btn.disabled = false;
    }
  };
  btn.onclick = () => void submit();
  keyHandler = (key) => {
    const i = fields.indexOf(document.activeElement as HTMLElement);
    if (key === 'up') fields[Math.max(0, i - 1)].focus();
    else if (key === 'down') fields[Math.min(fields.length - 1, i + 1)].focus();
    else if (key === 'ok') {
      if (document.activeElement === btn) void submit();
      else fields[Math.min(fields.length - 1, i + 1)].focus();
    } else if (key === 'back' && i <= 0) exitApp();
  };
  root.replaceChildren(h('div', { className: 'tv-login' }, h('h1', {}, 'skiibox'), user, pass, err, btn));
  user.focus();
}

// ---- Live TV ----

async function showLive(s: Session) {
  keyHandler = null;
  root.replaceChildren(h('div', { className: 'guide-msg' }, 'Loading channels…'));
  let channels: ChannelSummary[];
  let cfg: { jellyfinUrl: string };
  let themes: ThemeList;
  let prefs: UserPrefs;
  try {
    [channels, cfg, themes, prefs] = await Promise.all([
      api<ChannelSummary[]>('GET', '/api/channels'),
      api<{ jellyfinUrl: string }>('GET', '/api/client-config', undefined, false),
      api<ThemeList>('GET', '/api/themes'),
      api<UserPrefs>('GET', '/api/me/prefs'),
    ]);
  } catch (ex) {
    root.replaceChildren(h('div', { className: 'guide-msg' }, (ex as Error).message, h('br'), 'Press OK to retry.'));
    keyHandler = (key) => (key === 'ok' ? void showLive(s) : key === 'back' ? exitApp() : undefined);
    return;
  }
  channels.sort((a, b) => a.number - b.number);
  const themeFor = (c: ChannelSummary | undefined): Theme => {
    const byId = (id: string | null | undefined) => themes.themes.find((t) => t.id === id);
    return byId(prefs.themeId) ?? byId(c?.screen.themeId) ?? byId(themes.defaultThemeId) ?? themes.themes[0];
  };
  applyTheme(themeFor(undefined));
  if (!channels.length) {
    root.replaceChildren(h('div', { className: 'guide-msg' }, 'No channels yet. Add some in the skiibox admin page.'));
    keyHandler = (key) => (key === 'back' ? exitApp() : key === 'ok' ? void showLive(s) : undefined);
    return;
  }

  const get = <T,>(p: string) => api<T>('GET', p);
  const player = new ChannelPlayer({
    api: get,
    jellyfinUrl: cfg.jellyfinUrl,
    token: s.token,
    userId: s.user.id,
    transcodeFallback: true,
  });
  player.setPrefs(prefs);
  const banner = h('div', { className: 'banner', hidden: true });
  const digits = h('div', { className: 'digits', hidden: true });
  const toast = h('div', { className: 'toast', hidden: true });
  const guide = new Guide(get, (id) => {
    const i = channels.findIndex((c) => c.id === id);
    if (i >= 0) tune(i);
  });
  guide.close();
  const dialog = h('div', { className: 'dialog', hidden: true });
  const settings = h('div', { className: 'settings', hidden: true });
  const pairing = h('div', { className: 'settings', hidden: true });
  root.replaceChildren(player.el, banner, digits, toast, guide.el, dialog, settings, pairing);

  let idx = Math.max(0, channels.findIndex((c) => c.id === localStorage.getItem(LAST_CHANNEL)));
  let tuneTimer = 0;
  let bannerTimer = 0;
  let bannerGen = 0;

  if (PREVIEW) {
    window.addEventListener('message', (e) => {
      if (e.origin === location.origin && e.data?.type === 'skiibox-theme') applyTheme(e.data.theme as Theme);
    });
    void guide.open(channels[0].id);
    return;
  }

  function tune(i: number) {
    idx = (i + channels.length) % channels.length;
    const c = channels[idx];
    applyTheme(themeFor(c));
    localStorage.setItem(LAST_CHANNEL, c.id);
    showBanner(c);
    // Wait for the remote to settle when flicking through channels.
    clearTimeout(tuneTimer);
    tuneTimer = window.setTimeout(() => void player.tune(c), 350);
  }

  function showBanner(c: ChannelSummary) {
    const gen = ++bannerGen;
    const head = h('div', { className: 'banner-ch' }, h('span', { className: 'num' }, String(c.number)), c.name);
    if (c.logoUrl) head.prepend(h('img', { src: c.logoUrl, alt: '' }));
    const body = h('div', { className: 'banner-body' });
    banner.replaceChildren(head, body);
    banner.hidden = false;
    clearTimeout(bannerTimer);
    bannerTimer = window.setTimeout(() => (banner.hidden = true), 6000);
    get<NowPlaying>(`/api/channels/${c.id}/now`)
      .then((np) => {
        if (gen !== bannerGen) return;
        const progs = [np.item, ...np.upcoming].filter((p): p is ScheduleItem => p?.kind === 'programme');
        const nowProg = np.item?.kind === 'programme' ? np.item : null;
        const nextProg = progs.find((p) => p !== nowProg);
        const line = (tag: string, p: ScheduleItem) =>
          h('div', {}, h('span', { className: 'tag' }, tag), `${clock(p.start)}  ${label(p)}`);
        if (nowProg) body.append(line('Now', nowProg));
        else body.append(h('div', {}, h('span', { className: 'tag' }, 'Now'), np.item && np.item.kind !== 'offline' ? 'Break' : 'Off air'));
        if (nextProg) body.append(line('Next', nextProg));
      })
      .catch(() => {});
  }

  function flash(text: string) {
    toast.textContent = text;
    toast.hidden = false;
    setTimeout(() => (toast.hidden = true), 2000);
  }

  // Number entry: up to 3 digits, tunes after a short pause.
  let typed = '';
  let digitTimer = 0;
  function digit(d: number) {
    typed += String(d);
    digits.textContent = typed;
    digits.hidden = false;
    clearTimeout(digitTimer);
    const go = () => {
      const n = Number(typed);
      typed = '';
      digits.hidden = true;
      const i = channels.findIndex((c) => c.number === n);
      if (i >= 0) tune(i);
      else flash(`No channel ${n}`);
    };
    if (typed.length >= 3) go();
    else digitTimer = window.setTimeout(go, 1500);
  }

  // Back on live TV: exit, sign out or cancel.
  let choice = 0;
  const options: [string, () => void][] = [
    ['Cancel', () => (dialog.hidden = true)],
    [
      'Settings',
      () => {
        dialog.hidden = true;
        openSettings();
      },
    ],
    [
      'Phone remote',
      () => {
        dialog.hidden = true;
        pairing.hidden = false;
        pairing.replaceChildren(h('div', { className: 'remote-box' }, 'Loading…'));
        void phone.panel().then((p) => pairing.replaceChildren(p));
      },
    ],
    ['Exit', exitApp],
    [
      'Sign out',
      () => {
        player.stop();
        signOut();
      },
    ],
  ];
  function renderDialog() {
    dialog.replaceChildren(
      h('div', { className: 'dialog-box' }, h('h2', {}, 'Exit skiibox?'), h('div', { className: 'dialog-buttons' }, ...options.map(([t], i) => h('span', { className: i === choice ? 'focus' : '' }, t)))),
    );
  }

  // ---- Viewer settings ----
  type Row = { label: string; value: () => string; change: (dir: number) => void };
  const flag = (label: string, k: 'watermark' | 'cueMarks' | 'pauseIcon' | 'skipAds' | 'skipBumpers'): Row => ({
    label,
    value: () => (prefs[k] ? 'On' : 'Off'),
    change: () => (prefs = { ...prefs, [k]: !prefs[k] }),
  });
  const themeIds = [null, ...themes.themes.map((t) => t.id)];
  const rows: Row[] = [
    {
      label: 'Theme',
      value: () => themes.themes.find((t) => t.id === prefs.themeId)?.name ?? 'Channel default',
      change: (dir) => {
        const i = themeIds.indexOf(prefs.themeId);
        prefs = { ...prefs, themeId: themeIds[(i + dir + themeIds.length) % themeIds.length] };
      },
    },
    flag('Channel logo', 'watermark'),
    flag('Cue marks', 'cueMarks'),
    flag('Pause icon', 'pauseIcon'),
    flag('Skip ads', 'skipAds'),
    flag('Skip "coming up next"', 'skipBumpers'),
  ];
  let row = 0;
  function renderSettings() {
    settings.replaceChildren(
      h(
        'div',
        { className: 'settings-box' },
        h('h2', {}, `Settings for ${s.user.name}`),
        ...rows.map((r, i) => h('div', { className: 'settings-row' + (i === row ? ' focus' : '') }, h('span', {}, r.label), h('strong', {}, `‹ ${r.value()} ›`))),
        h('p', {}, 'Skipping puts you ahead of the channel until you change channel.'),
      ),
    );
  }
  function openSettings() {
    row = 0;
    renderSettings();
    settings.hidden = false;
  }
  function settingsKey(key: Key) {
    if (key === 'up') row = Math.max(0, row - 1);
    else if (key === 'down') row = Math.min(rows.length - 1, row + 1);
    else if (key === 'ok' || key === 'right' || key === 'left') {
      rows[row].change(key === 'left' ? -1 : 1);
      player.setPrefs(prefs);
      applyTheme(themeFor(channels[idx]));
      void api('PUT', '/api/me/prefs', prefs).catch(() => flash("Couldn't save settings"));
    } else if (key === 'back') {
      settings.hidden = true;
      return;
    }
    renderSettings();
  }

  // Phone remote key presses go through the same handler as the TV remote.
  const phone = new PhoneRemote(
    (key, d) => keyHandler?.(key, d),
    () => {
      pairing.hidden = true;
      flash('Phone remote connected');
    },
  );
  void phone.start();

  keyHandler = (key, d) => {
    if (!pairing.hidden) {
      if (key === 'back' || key === 'ok') pairing.hidden = true;
      return;
    }
    if (!settings.hidden) return settingsKey(key);
    if (!dialog.hidden) {
      if (key === 'left') choice = Math.max(0, choice - 1);
      else if (key === 'right') choice = Math.min(options.length - 1, choice + 1);
      else if (key === 'ok') return options[choice][1]();
      else if (key === 'back') return void (dialog.hidden = true);
      return renderDialog();
    }
    if (guide.isOpen) {
      guide.handle(key);
      return;
    }
    switch (key) {
      case 'up':
      case 'chup':
        return tune(idx + 1);
      case 'down':
      case 'chdown':
        return tune(idx - 1);
      case 'ok':
      case 'guide':
        banner.hidden = true;
        return void guide.open(channels[idx].id);
      case 'digit':
        return digit(d!);
      case 'pause':
        return player.pause();
      case 'play':
        return player.resume();
      case 'playpause':
        return player.togglePause();
      case 'back':
        choice = 0;
        renderDialog();
        dialog.hidden = false;
        return;
      default:
        showBanner(channels[idx]);
    }
  };

  // The TV suspends the app in the background: catch up with the schedule on return.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) player.stop();
    else void player.tune(channels[idx]);
  });

  tune(idx);
}

const s = session();
if (s) void showLive(s);
else showLogin();
