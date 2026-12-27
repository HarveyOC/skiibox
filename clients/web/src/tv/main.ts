// TV interface (webOS first): full-screen live channel, remote-key navigation, guide.
// Served by skiibox at /watch/tv.html and loaded by the webOS launcher app.
import type { ChannelSummary, NowPlaying, ProgrammeInfo, ScheduleItem, Theme, ThemeList, UserPrefs } from '@skiibox/shared';
import { api, login, session, setSession, signOut, type Session } from '../api';
import { ChannelPlayer, label } from '../player';
import { comingUp, whole } from '../airings';
import { applyTheme } from '../theme';
import { Timeline } from '../timeline';
import { Skiifax } from './skiifax';
import { Guide } from './guide';
import { keyOf, type Key } from './keys';
import { PinPad } from './pinpad';
import { forget, pinOf, profiles, remember, setPin, switchProfile, switching, type Profile } from './profiles';
import { TownPicker } from './townpicker';
import { PhoneRemote } from './remote';
import { icon } from './icons';
import { h, longClock, shortClock } from './util';
import '@fontsource-variable/space-grotesk';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import '../style.css';
import './tv.css';

const root = document.getElementById('root')!;
/** Opened by the admin theme designer in a frame: shows the guide and takes themes by message. */
const PREVIEW = new URLSearchParams(location.search).has('preview');
/** The Fire TV and Google TV app adds its name to the user agent. Those remotes have no colour or Info buttons. */
const ANDROID_TV = /skiibox-(androidtv|firetv)/.test(navigator.userAgent);
document.body.classList.toggle('no-colour-keys', ANDROID_TV);
const LAST_CHANNEL = 'skiibox.tv.lastChannel';
let keyHandler: ((key: Key, digit?: number) => void) | null = null;
/** On live TV a short OK pauses and a held OK opens the guide. Gives the hold's action, or null when OK acts at once. */
let okHold: (() => (() => void) | null) | null = null;
/** 0 = not pressed, -1 = the hold has been used, otherwise the timer waiting to see if it's a hold. */
let okTimer = 0;
const OK_HOLD_MS = 600;

document.addEventListener('keydown', (e) => {
  const k = keyOf(e);
  if (!k || !keyHandler) return;
  // Leave typing keys alone in text fields.
  const typing = document.activeElement instanceof HTMLInputElement;
  if (typing && !(k.key === 'up' || k.key === 'down' || k.key === 'ok' || (k.key === 'back' && e.keyCode !== 8))) return;
  e.preventDefault();
  if (k.key === 'ok') {
    if (e.repeat || okTimer > 0) return;
    okTimer = 0;
    const hold = okHold?.();
    if (hold) {
      okTimer = window.setTimeout(() => {
        okTimer = -1;
        hold();
      }, OK_HOLD_MS);
      return;
    }
  }
  keyHandler(k.key, k.digit);
});

// A short press of OK acts when it's let go.
document.addEventListener('keyup', (e) => {
  if (keyOf(e)?.key !== 'ok') return;
  const short = okTimer > 0;
  clearTimeout(okTimer);
  okTimer = 0;
  if (short) keyHandler?.('ok');
});

// Phone remote key presses go through the same handler as the TV remote.
const phone = new PhoneRemote((key, d) => keyHandler?.(key, d));

function exitApp() {
  window.close();
}

// ---- Sign-in ----

interface LoginOptions {
  username?: string;
  message?: string;
  /** Signing in as this person removes their PIN. */
  forgotPin?: string;
  onBack?: () => void;
}

function showLogin(opts: LoginOptions = {}) {
  const user = h('input', { placeholder: 'Jellyfin username', value: opts.username ?? '' });
  const pass = h('input', { type: 'password', placeholder: 'Password' });
  const btn = h('button', {}, 'Sign in');
  const err = h('div', { className: 'error' }, opts.message ?? '');
  const fields: HTMLElement[] = [user, pass, btn];
  const submit = async () => {
    err.textContent = '';
    btn.disabled = true;
    try {
      const s = await login(user.value, pass.value);
      remember(s);
      if (opts.forgotPin === s.user.id) setPin(s.user.id, undefined);
      void showLive(s);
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
    } else if (key === 'back' && opts.onBack) opts.onBack();
    else if (key === 'back' && i <= 0) exitApp();
  };
  root.replaceChildren(h('div', { className: 'tv-login' }, h('h1', {}, 'skiibox'), user, pass, err, btn));
  (opts.username ? pass : user).focus();
}

// ---- Who's watching? ----

const PICKER_COLS = 5;

function showPicker(currentId?: string) {
  const people = profiles();
  let focus = Math.max(0, people.findIndex((p) => p.user.id === currentId));
  const tile = (name: string, face: string, locked = false) =>
    h('div', { className: 'who-tile' }, h('div', { className: 'who-face' }, face), h('div', { className: 'who-name' }, name), h('div', { className: 'who-lock' }, locked ? 'PIN' : ''));
  const tiles = [...people.map((p) => tile(p.user.name, [...p.user.name][0].toUpperCase(), !!p.pin)), tile('Add person', '+')];
  const render = () => {
    tiles.forEach((t, i) => t.classList.toggle('focus', i === focus));
    tiles[focus].scrollIntoView({ block: 'nearest' });
  };
  keyHandler = (key) => {
    if (key === 'left') focus = Math.max(0, focus - 1);
    else if (key === 'right') focus = Math.min(tiles.length - 1, focus + 1);
    else if (key === 'up' && focus >= PICKER_COLS) focus -= PICKER_COLS;
    else if (key === 'down' && focus + PICKER_COLS < tiles.length) focus += PICKER_COLS;
    else if (key === 'back') return exitApp();
    else if (key === 'ok') return focus < people.length ? choose(people[focus]) : showLogin({ onBack: () => showPicker() });
    render();
  };
  root.replaceChildren(h('div', { className: 'who' }, h('h1', {}, "Who's watching?"), h('div', { className: 'who-list' }, ...tiles)));
  render();
}

function choose(p: Profile) {
  const back = () => showPicker(p.user.id);
  if (!p.pin) return void openProfile(p);
  const pad = new PinPad({
    title: `PIN for ${p.user.name}`,
    onPin: (pin) => {
      if (pin !== p.pin) return 'Wrong PIN';
      void openProfile(p);
    },
    onBack: back,
    onForgot: () => showLogin({ username: p.user.name, message: 'Sign in with your password to remove the PIN.', forgotPin: p.user.id, onBack: back }),
  });
  keyHandler = (key, d) => pad.handle(key, d);
  root.replaceChildren(h('div', { className: 'who' }, pad.el));
}

async function openProfile(p: Profile) {
  keyHandler = null;
  const res = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${p.token}` } }).catch(() => null);
  if (res?.status === 401)
    return showLogin({ username: p.user.name, message: 'Please sign in again.', onBack: () => showPicker(p.user.id) });
  setSession(p);
  void showLive(p);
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
    return byId(prefs.themeId) ?? byId(themes.defaultThemeId) ?? themes.themes[0];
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
  const timeline = new Timeline(player, get);
  document.body.classList.toggle('reduce-motion', prefs.reduceMotion);
  const banner = h('div', { className: 'banner', hidden: true });
  const digits = h('div', { className: 'digits', hidden: true });
  const toast = h('div', { className: 'toast', hidden: true });
  const info = h('div', { className: 'info-panel', hidden: true });
  const categories = await get<string[]>('/api/categories').catch(() => [] as string[]);
  function toggleFavourite(id: string) {
    const on = !prefs.favourites.includes(id);
    prefs = { ...prefs, favourites: on ? [...prefs.favourites, id] : prefs.favourites.filter((x) => x !== id) };
    const c = channels.find((x) => x.id === id);
    flash(on ? `${c?.name ?? 'Channel'} added to favourites` : `${c?.name ?? 'Channel'} removed from favourites`);
    void api('PUT', '/api/me/prefs', prefs).catch(() => flash("Couldn't save favourites"));
  }
  const guide = new Guide({
    api: get,
    onTune: (id) => {
      const i = channels.findIndex((c) => c.id === id);
      if (i >= 0) tune(i);
    },
    categories: () => categories,
    favourites: () => prefs.favourites,
    toggleFavourite: (id) => {
      toggleFavourite(id);
    },
    reduceMotion: () => prefs.reduceMotion,
  });
  guide.close();
  const skiifax = new Skiifax({ api: get, reduceMotion: () => prefs.reduceMotion, message: flash });
  const dialog = h('div', { className: 'dialog', hidden: true });
  const settings = h('div', { className: 'settings', hidden: true });
  const pairing = h('div', { className: 'settings', hidden: true });
  const pinBox = h('div', { className: 'settings', hidden: true });
  root.replaceChildren(player.el, banner, info, timeline.el, digits, toast, guide.el, skiifax.el, dialog, settings, pairing, pinBox);

  let idx = Math.max(0, channels.findIndex((c) => c.id === localStorage.getItem(LAST_CHANNEL)));
  let tuneTimer = 0;
  let bannerTimer = 0;
  let bannerGen = 0;

  if (PREVIEW) {
    window.addEventListener('message', (e) => {
      if (e.origin === location.origin && e.data?.type === 'skiibox-theme') {
        applyTheme(e.data.theme as Theme);
        guide.restyle();
      }
    });
    void guide.open(channels[0].id);
    return;
  }

  function tune(i: number) {
    idx = (i + channels.length) % channels.length;
    const c = channels[idx];
    timeline.close();
    applyTheme(themeFor(c));
    localStorage.setItem(LAST_CHANNEL, c.id);
    showBanner(c);
    // Wait for the remote to settle when flicking through channels.
    clearTimeout(tuneTimer);
    tuneTimer = window.setTimeout(() => void player.tune(c), 350);
  }

  // Info banner: Left/Right step through later programmes, as on a 2000s satellite box.
  let bannerProgs: ScheduleItem[] = [];
  let bannerNow: string | null = null;
  let bannerPos = 0;
  let bannerChannel: ChannelSummary | null = null;

  // Modern banner: glass card with the show's artwork, a progress bar and what's next.
  const bannerArt = h('img', { className: 'mb-art', alt: '' });
  bannerArt.onload = () => bannerArt.classList.add('on');
  bannerArt.onerror = () => bannerArt.classList.remove('on');
  function renderModernBanner() {
    const c = bannerChannel!;
    const now = Date.now();
    const list = bannerNow !== null && bannerPos === 0 ? [null, ...bannerProgs] : bannerProgs.slice(bannerPos - (bannerNow !== null ? 1 : 0));
    const [cur, next] = list;
    const art = cur?.jellyfinId ? `/api/art/${encodeURIComponent(cur.jellyfinId)}/backdrop` : '';
    if (bannerArt.dataset.src !== art) {
      bannerArt.dataset.src = art;
      bannerArt.classList.remove('on');
      if (art) bannerArt.src = art;
    }
    const live = !cur || (cur.start <= now && bannerPos === 0);
    const head = h('div', { className: 'mb-ch' }, h('span', { className: 'mb-num' }, String(c.number)), h('span', {}, c.name));
    if (c.logoUrl) head.prepend(h('img', { src: c.logoUrl, alt: '' }));
    if (prefs.favourites.includes(c.id)) head.append(icon('starSolid', 'mb-fav'));
    const main = h(
      'div',
      { className: 'mb-main' },
      h('div', { className: 'mb-top' }, head, h('span', { className: 'mb-clock' }, longClock(now))),
      h(
        'div',
        { className: 'mb-now' },
        h('span', { className: 'mg-chip' + (live ? ' live' : '') }, live ? 'Now' : shortClock(cur!.start)),
        h('span', { className: 'mb-title' }, cur ? label(cur) : bannerNow ?? 'Nothing scheduled'),
      ),
    );
    if (cur && live) {
      const pct = Math.max(0, Math.min(100, ((now - cur.start) / (cur.end - cur.start)) * 100));
      const bar = h('div', { className: 'mg-progress' }, h('i', { style: `width:${pct}%` }));
      main.append(h('div', { className: 'mb-times' }, h('span', {}, shortClock(cur.start)), bar, h('span', {}, shortClock(cur.end))));
    }
    if (next) main.append(h('div', { className: 'mb-next' }, h('span', { className: 'mb-label' }, `Next ${shortClock(next.start)}`), label(next)));
    main.append(
      h(
        'div',
        { className: 'banner-keys' },
        h('span', {}, icon('navLeft'), icon('navRight'), 'Later'),
        h('span', {}, h('i', { className: 'key red' }), 'Info'),
        h('span', {}, h('i', { className: 'key green' }), 'Subtitles'),
        h('span', {}, h('i', { className: 'key yellow' }), 'SKIIFAX'),
        h('span', {}, h('i', { className: 'key blue' }), 'Favourite'),
        h('span', {}, h('b', { className: 'okkey' }, 'OK'), 'Pause'),
        h('span', {}, h('b', { className: 'okkey' }, 'Hold OK'), 'Guide'),
        ...(ANDROID_TV ? [h('span', {}, h('b', { className: 'okkey' }, 'Back'), 'More')] : []),
      ),
    );
    banner.replaceChildren(h('div', { className: 'mb-artbox' }, bannerArt, icon('tv', 'mb-ph')), main);
  }

  function renderBanner() {
    if (!document.body.classList.contains('theme-classic')) return renderModernBanner();
    const c = bannerChannel!;
    const head = h('div', { className: 'banner-ch' }, h('span', { className: 'num' }, String(c.number)), h('span', {}, c.name));
    if (c.logoUrl) head.prepend(h('img', { src: c.logoUrl, alt: '' }));
    if (prefs.favourites.includes(c.id)) head.append(h('span', { className: 'fav' }));
    const body = h('div', { className: 'banner-body' });
    const line = (tag: string, title: string, dim = false) =>
      body.append(h('div', { className: dim ? 'later' : '' }, h('span', { className: 'tag' }, tag), h('span', { className: 'title' }, title)));
    const list = bannerNow !== null && bannerPos === 0 ? [null, ...bannerProgs] : bannerProgs.slice(bannerPos - (bannerNow !== null ? 1 : 0));
    list.slice(0, 2).forEach((p, i) => {
      if (!p) return line('NOW', bannerNow!);
      const live = p.start <= Date.now() && bannerPos === 0;
      line(live ? 'NOW' : shortClock(p.start), label(p), i > 0);
    });
    if (!list.length) line('', 'Nothing scheduled');
    const keys = h(
      'div',
      { className: 'banner-keys' },
      h('span', {}, h('i', { className: 'key diamond-h' }), 'Time'),
      h('span', {}, h('i', { className: 'key diamond-v' }), 'Channel'),
      h('span', {}, h('i', { className: 'key red' }), 'Info'),
      h('span', {}, h('i', { className: 'key green' }), 'Subtitles'),
      h('span', {}, h('i', { className: 'key yellow' }), 'SKIIFAX'),
      h('span', {}, h('i', { className: 'key blue' }), 'Favourite'),
      ...(ANDROID_TV ? [h('span', {}, h('b', { className: 'okkey' }, 'Back'), 'More')] : []),
    );
    banner.replaceChildren(h('div', { className: 'banner-top' }, head, h('span', { className: 'banner-clock' }, longClock(Date.now()))), body, keys);
  }

  function bannerTimeout() {
    clearTimeout(bannerTimer);
    bannerTimer = window.setTimeout(() => (banner.hidden = true), 6000);
  }

  function showBanner(c: ChannelSummary) {
    const gen = ++bannerGen;
    timeline.hide();
    bannerChannel = c;
    bannerProgs = [];
    bannerNow = null;
    bannerPos = 0;
    renderBanner();
    banner.hidden = false;
    bannerTimeout();
    get<NowPlaying>(`/api/channels/${c.id}/now`)
      .then((np) => {
        if (gen !== bannerGen) return;
        bannerProgs = [...(np.item?.kind === 'programme' ? [whole(np.item)] : []), ...comingUp(np)];
        // During a break or off air, the first line says so.
        if (np.item?.kind !== 'programme') bannerNow = np.item && np.item.kind !== 'offline' ? 'Break' : 'Off air';
        renderBanner();
      })
      .catch(() => {});
  }

  // Info panel (red or INFO): season and episode, and the episode's description, or the show's if it has none.
  let infoGen = 0;
  function showInfo() {
    const gen = ++infoGen;
    const c = channels[idx];
    const p = player.currentItem;
    banner.hidden = true;
    timeline.hide();
    const head = h('div', { className: 'banner-ch' }, h('span', { className: 'num' }, String(c.number)), h('span', {}, c.name));
    const body = h('div', { className: 'info-body' });
    info.replaceChildren(head, body);
    info.hidden = false;
    if (p?.kind !== 'programme') {
      body.append(h('div', { className: 'info-title' }, p?.kind === 'offline' || !p ? 'Off air' : 'Break'));
      return;
    }
    const se = [p.season != null ? `Series ${p.season}` : '', p.episode != null ? `Episode ${p.episode}` : ''].filter(Boolean).join(', ');
    body.append(h('div', { className: 'info-title' }, label(p)));
    if (p.seriesName && p.title !== p.seriesName) body.append(h('div', { className: 'info-ep' }, p.title));
    body.append(h('div', { className: 'info-meta' }, [se, `${shortClock(whole(p).start)} – ${shortClock(whole(p).end)}`].filter(Boolean).join('  ·  ')));
    const text = h('p', { className: 'info-text' });
    body.append(text);
    if (!p.jellyfinId) return;
    get<ProgrammeInfo>(`/api/info/${encodeURIComponent(p.jellyfinId)}`)
      .then((r) => {
        if (gen === infoGen) text.textContent = r.overview ?? 'No description';
      })
      .catch(() => {
        if (gen === infoGen) text.textContent = 'No description';
      });
  }

  function stepBanner(d: number) {
    const max = bannerProgs.length - 1 + (bannerNow !== null ? 1 : 0);
    bannerPos = Math.max(0, Math.min(max - 1, bannerPos + d));
    renderBanner();
    bannerTimeout();
  }

  function openSkiifax() {
    banner.hidden = true;
    timeline.hide();
    skiifax.open();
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
      // In the guide a number moves the cursor to that channel; on live TV it tunes.
      if (guide.isOpen) {
        if (!guide.jump(n)) flash(`No channel ${n}`);
        return;
      }
      const i = channels.findIndex((c) => c.number === n);
      if (i >= 0) tune(i);
      else flash(`No channel ${n}`);
    };
    if (typed.length >= 3) go();
    else digitTimer = window.setTimeout(go, 1500);
  }

  // Back on live TV: exit, switch profile, sign out or cancel.
  let choice = 0;
  const fromDialog = (label: string, key: Key): [string, () => void] => [
    label,
    () => {
      dialog.hidden = true;
      keyHandler?.(key);
    },
  ];
  const options: [string, () => void][] = [
    ['Cancel', () => (dialog.hidden = true)],
    ...(ANDROID_TV ? [fromDialog('Info', 'info'), fromDialog('Subtitles', 'green'), fromDialog('Favourite', 'blue')] : []),
    [
      'Settings',
      () => {
        dialog.hidden = true;
        openSettings();
      },
    ],
    [
      // Fire TV and Google TV remotes have no yellow button.
      'SKIIFAX',
      () => {
        dialog.hidden = true;
        openSkiifax();
      },
    ],
    [
      'Switch profile',
      () => {
        player.stop();
        switchProfile();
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
        forget(s.user.id);
        signOut();
      },
    ],
  ];
  /** Buttons per row, matching .dialog-buttons.grid. */
  const DIALOG_COLS = 5;
  function renderDialog() {
    dialog.replaceChildren(
      h('div', { className: 'dialog-box' }, h('h2', {}, 'Exit skiibox?'), h('div', { className: 'dialog-buttons' + (ANDROID_TV ? ' grid' : '') }, ...options.map(([t], i) => h('span', { className: i === choice ? 'focus' : '' }, t)))),
    );
  }

  // ---- Viewer settings ----
  type Row = { label: string; value: () => string; change: (dir: number) => void };
  const flag = (label: string, k: 'watermark' | 'cueMarks' | 'pauseIcon' | 'skipAds' | 'skipBumpers' | 'reduceMotion'): Row => ({
    label,
    value: () => (prefs[k] ? 'On' : 'Off'),
    change: () => (prefs = { ...prefs, [k]: !prefs[k] }),
  });
  const themeIds = [null, ...themes.themes.map((t) => t.id)];
  const rows: Row[] = [
    {
      label: 'Theme',
      value: () => themes.themes.find((t) => t.id === prefs.themeId)?.name ?? 'Default',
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
    flag('Reduce motion', 'reduceMotion'),
    {
      label: 'SKIIFAX weather town',
      value: () => prefs.weatherTown?.name ?? 'London',
      change: openTowns,
    },
    {
      label: 'Profile PIN on this TV',
      value: () => (pinOf(s.user.id) ? 'On' : 'Off'),
      change: () => (pinOf(s.user.id) ? setPin(s.user.id, undefined) : openPinSetup()),
    },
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
  // Setting a PIN: type it twice.
  let pinPad: PinPad | null = null;
  function openPinSetup(first?: string, message?: string) {
    pinPad = new PinPad({
      title: first ? 'Type the PIN again' : 'Choose a 4-digit PIN',
      message,
      onPin: (pin) => {
        if (!first) return openPinSetup(pin);
        if (pin !== first) return openPinSetup(undefined, "Those didn't match. Try again.");
        setPin(s.user.id, pin);
        closePin();
        renderSettings();
      },
      onBack: closePin,
    });
    pinBox.replaceChildren(pinPad.el);
    pinBox.hidden = false;
  }
  function closePin() {
    pinPad = null;
    pinBox.hidden = true;
  }
  const savePrefs = () => void api('PUT', '/api/me/prefs', prefs).catch(() => flash("Couldn't save settings"));
  let towns: TownPicker | null = null;
  function openTowns() {
    towns = new TownPicker({
      api: get,
      onPick: (town) => {
        prefs = { ...prefs, weatherTown: town };
        savePrefs();
        closeTowns();
        renderSettings();
      },
      onBack: closeTowns,
    });
    pinBox.replaceChildren(towns.el);
    pinBox.hidden = false;
    towns.focus();
  }
  function closeTowns() {
    towns = null;
    pinBox.hidden = true;
    pinBox.replaceChildren();
  }
  function settingsKey(key: Key) {
    if (key === 'up') row = Math.max(0, row - 1);
    else if (key === 'down') row = Math.min(rows.length - 1, row + 1);
    else if (key === 'ok' || key === 'right' || key === 'left') {
      rows[row].change(key === 'left' ? -1 : 1);
      player.setPrefs(prefs);
      document.body.classList.toggle('reduce-motion', prefs.reduceMotion);
      applyTheme(themeFor(channels[idx]));
      savePrefs();
    } else if (key === 'back') {
      settings.hidden = true;
      return;
    }
    renderSettings();
  }

  phone.onPaired = () => {
    pairing.hidden = true;
    flash('Phone remote connected');
  };
  void phone.start();

  okHold = () => {
    const busy = [pairing, pinBox, settings, dialog, info, skiifax.el].some((x) => !x.hidden);
    return busy || guide.isOpen ? null : () => keyHandler?.('guide');
  };

  keyHandler = (key, d) => {
    if (!pairing.hidden) {
      if (key === 'back' || key === 'ok') pairing.hidden = true;
      return;
    }
    if (pinPad) return pinPad.handle(key, d);
    if (towns) return towns.handle(key);
    if (!settings.hidden) return settingsKey(key);
    if (!dialog.hidden) {
      if (key === 'left') choice = Math.max(0, choice - 1);
      else if (key === 'right') choice = Math.min(options.length - 1, choice + 1);
      else if (ANDROID_TV && key === 'up' && choice >= DIALOG_COLS) choice -= DIALOG_COLS;
      else if (ANDROID_TV && key === 'down' && choice + DIALOG_COLS < options.length) choice += DIALOG_COLS;
      else if (key === 'ok') return options[choice][1]();
      else if (key === 'back') return void (dialog.hidden = true);
      return renderDialog();
    }
    if (skiifax.isOpen && skiifax.handle(key, d)) return;
    if (!info.hidden && (key === 'back' || key === 'ok' || key === 'red' || key === 'info')) return void (info.hidden = true);
    info.hidden = true;
    if (guide.isOpen) {
      if (key === 'digit') return digit(d!);
      guide.handle(key);
      return;
    }
    // Left and Right rewind and fast forward, except while the banner is up: there they step through later programmes.
    if (banner.hidden) {
      if (key === 'left') key = 'rewind';
      else if (key === 'right') key = 'forward';
    }
    if (key === 'back' && timeline.visible) return timeline.hide();
    switch (key) {
      // Down and CH+ go to the next number, as in the guide list; Up and CH- go back.
      case 'down':
      case 'chup':
        return tune(idx + 1);
      case 'up':
      case 'chdown':
        return tune(idx - 1);
      case 'guide':
        banner.hidden = true;
        timeline.hide();
        return void guide.open(channels[idx].id);
      case 'digit':
        return digit(d!);
      case 'ok':
      case 'pause':
      case 'play':
      case 'playpause':
      case 'rewind':
      case 'forward':
        banner.hidden = true;
        if (key === 'rewind' || key === 'forward') timeline.move(key === 'rewind' ? -1 : 1);
        else if (key === 'playpause' || key === 'ok') timeline.toggle();
        else timeline.setPaused(key === 'pause');
        return;
      case 'red':
      case 'info':
        return showInfo();
      case 'green':
        return flash(player.cycleSubtitles());
      case 'yellow':
        return openSkiifax();
      case 'blue':
        toggleFavourite(channels[idx].id);
        if (!banner.hidden) renderBanner();
        return;
      case 'left':
      case 'right':
        return stepBanner(key === 'left' ? -1 : 1);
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
    if (document.hidden) {
      timeline.close();
      player.stop();
    } else void player.tune(channels[idx]);
  });

  tune(idx);
}

const s = session();
if (PREVIEW) {
  if (s) void showLive(s);
  else showLogin();
} else {
  if (s) remember(s);
  const people = profiles();
  const pick = switching();
  if (!people.length) showLogin();
  else if (s && people.length === 1 && !people[0].pin && !pick) void showLive(s);
  else {
    phone.resume();
    showPicker(s?.user.id);
  }
}
