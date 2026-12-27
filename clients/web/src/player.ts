// Channel player: plays a skiibox channel's timeline in a <video>, in step with the wall clock,
// and draws the on-screen extras (watermark, next strip, cue mark, bumper, offline screen, pause icon).
// DOM-only (no framework) so the TV clients can reuse it.
import type { ChannelSummary, NowPlaying, ScheduleItem, ScheduleKind, UserPrefs } from '@skiibox/shared';
import type Hls from 'hls.js';
import { comingUp, resumes } from './airings';
import { Radio } from './radio';

export interface PlayerOptions {
  /** Fetches a skiibox API path (with the user's token). */
  api: <T>(path: string) => Promise<T>;
  jellyfinUrl: string;
  token: string;
  userId: string;
  /** Ask Jellyfin for an HLS transcode when a file won't direct-play. */
  transcodeFallback?: boolean;
}

/** What a viewer has switched on or off for themselves. */
export interface ViewerPrefs {
  watermark: boolean;
  cueMarks: boolean;
  pauseIcon: boolean;
  /** Break items this viewer jumps over, running ahead of the schedule until they change channel. */
  skip: ScheduleKind[];
}

const DEVICE_ID = 'skiibox-web-' + Math.random().toString(36).slice(2);
const BREAK_KINDS = new Set<ScheduleKind>(['ad', 'ident', 'bumper', 'standby']);

/** Profile used only when the browser can't direct-play a file: Jellyfin sends H.264/AAC over HLS. */
/** Audio codecs browsers decode themselves. Anything else plays silently, so it's transcoded instead. */
const BROWSER_AUDIO = new Set(['aac', 'mp3', 'mp2', 'opus', 'vorbis', 'flac']);
// Dolby audio works on TVs and in some desktop browsers (Edge, Safari) but not others (Chrome, Firefox).
const probe = document.createElement('video');
if (probe.canPlayType('audio/mp4; codecs="ac-3"')) BROWSER_AUDIO.add('ac3');
if (probe.canPlayType('audio/mp4; codecs="ec-3"')) BROWSER_AUDIO.add('eac3');

const TRANSCODE_PROFILE = {
  MaxStreamingBitrate: 40_000_000,
  DirectPlayProfiles: [],
  TranscodingProfiles: [
    {
      Container: 'ts',
      Type: 'Video',
      VideoCodec: 'h264',
      AudioCodec: 'aac',
      Protocol: 'hls',
      Context: 'Streaming',
      MaxAudioChannels: '2',
      BreakOnNonKeyFrames: true,
    },
  ],
  ContainerProfiles: [],
  CodecProfiles: [],
  SubtitleProfiles: [],
};

function div(className: string) {
  const d = document.createElement('div');
  d.className = className;
  d.hidden = true;
  return d;
}

export class ChannelPlayer {
  readonly el: HTMLDivElement;
  private video: HTMLVideoElement;
  private card: HTMLDivElement;
  private logo: HTMLImageElement;
  private strip = div('next-strip');
  private cue = div('cue');
  private pauseIcon = div('pause-icon');
  private music = new Audio();
  private radio = new Radio();
  private channel: ChannelSummary | null = null;
  private item: ScheduleItem | null = null;
  private np: NowPlaying | null = null;
  private timer = 0;
  private overlayTimers: number[] = [];
  private skewMs = 0;
  /** How far behind (positive, after a pause) or ahead (negative, after skipping) of the schedule this viewer is. */
  private lagMs = 0;
  /** The part of lagMs caused by ads and idents loading or buffering, won back at the next bumper. */
  private catchUpMs = 0;
  /** When the current ad or ident started loading or stalled; its wait is added to the lag once it plays. */
  private stalledAt: number | null = null;
  private pausedAt: number | null = null;
  /** This viewer paused, rewound or fast forwarded, so programmes also wait for loading instead of keeping to the clock. */
  private shifted = false;
  /** Between asking what's on and playing it: `item` may be the previous one. */
  private stale = true;
  private hls: Hls | null = null;
  private transcodeSession: string | null = null;
  private generation = 0;
  prefs: ViewerPrefs = { watermark: true, cueMarks: true, pauseIcon: true, skip: [] };
  /** Whether this viewer may see a Jellyfin item (parental limits), by id. */
  private visible = new Map<string, boolean>();
  /** Items whose main audio track the TV's browser can't decode (DTS, TrueHD…): played as a transcode. */
  private badAudio = new Set<string>();
  /** Text subtitle tracks per item (picture-based ones like PGS can't be shown by the browser). */
  private subs = new Map<string, { index: number; lang: string; name: string }[]>();
  /** Subtitles on: the language to pick (or '' for the first track). Null when off. Kept across programmes. */
  private subLang: string | null = null;
  private subUrl: string | null = null;

  /** Applies a viewer's saved settings. */
  setPrefs(u: UserPrefs) {
    const skip: ScheduleKind[] = [];
    if (u.skipAds) skip.push('ad', 'standby');
    if (u.skipBumpers) skip.push('bumper');
    this.prefs = { watermark: u.watermark, cueMarks: u.cueMarks, pauseIcon: u.pauseIcon, skip };
  }

  /** Jellyfin hides items over a user's parental rating; those are skipped for them. */
  private async canSee(id: string): Promise<boolean> {
    const known = this.visible.get(id);
    if (known !== undefined) return known;
    try {
      const res = await fetch(`${this.opts.jellyfinUrl}/Items?Ids=${id}&userId=${this.opts.userId}&Fields=MediaStreams&Limit=1`, {
        headers: { Authorization: this.authHeader() },
      });
      if (!res.ok) return true;
      type Stream = { Type: string; Codec?: string; IsDefault?: boolean; Index: number; Language?: string; DisplayTitle?: string; IsTextSubtitleStream?: boolean };
      const items = ((await res.json()) as { Items: { MediaStreams?: Stream[] }[] }).Items;
      const ok = items.length > 0;
      this.visible.set(id, ok);
      const audio = items[0]?.MediaStreams?.filter((s) => s.Type === 'Audio') ?? [];
      const main = audio.find((s) => s.IsDefault) ?? audio[0];
      if (main?.Codec && !BROWSER_AUDIO.has(main.Codec.toLowerCase())) this.badAudio.add(id);
      const text = items[0]?.MediaStreams?.filter((s) => s.Type === 'Subtitle' && s.IsTextSubtitleStream) ?? [];
      this.subs.set(id, text.map((s) => ({ index: s.Index, lang: s.Language ?? '', name: s.DisplayTitle ?? s.Language ?? `Track ${s.Index}` })));
      return ok;
    } catch {
      return true;
    }
  }

  constructor(private opts: PlayerOptions) {
    this.el = document.createElement('div');
    this.el.className = 'player';
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.card = document.createElement('div');
    this.card.className = 'card';
    this.logo = document.createElement('img');
    this.logo.className = 'logo';
    this.pauseIcon.append(document.createElement('span'), document.createElement('span'));
    this.music.loop = true;
    this.el.append(this.video, this.radio.el, this.card, this.logo, this.strip, this.cue, this.pauseIcon);
    this.video.addEventListener('error', () => void this.fallback());
    this.video.addEventListener('ended', () => this.blank());
    // Ads and idents play in full: time spent loading or buffering puts this viewer behind the schedule.
    this.video.addEventListener('waiting', () => {
      if (this.stalledAt === null && this.inFull() && !this.paused) this.stalledAt = this.wall();
    });
    this.video.addEventListener('playing', () => {
      if (this.stalledAt === null) return;
      const waited = this.wall() - this.stalledAt;
      this.stalledAt = null;
      if (!this.inFull() || waited <= 0) return;
      this.lagMs += waited;
      if (!this.shifted) this.catchUpMs += waited;
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.refresh(), Math.max(0, this.item!.end - this.now()));
    });
  }

  private inFull() {
    const kind = this.item?.kind;
    return kind === 'ad' || kind === 'ident' || (kind === 'programme' && this.shifted && this.channel?.kind !== 'radio');
  }

  /** Server time, corrected for this device's clock. */
  private wall() {
    return Date.now() + this.skewMs;
  }

  /** This viewer's point in the schedule. */
  private now() {
    return this.wall() - this.lagMs;
  }

  /** The schedule time on screen: stands still while paused or loading. */
  get position() {
    return (this.pausedAt ?? this.stalledAt ?? this.wall()) - this.lagMs;
  }

  /** The shared schedule's time. */
  get liveTime() {
    return this.wall();
  }

  /** Something from the tuned channel is loaded, so pausing and seeking make sense. */
  get ready() {
    return !!this.channel && !this.stale;
  }

  /**
   * Rewind or fast forward to a schedule time, for this viewer only, and play from there.
   * It can be ahead of the shared schedule. As with skipping ads, changing channel rejoins it.
   */
  seek(t: number) {
    if (!this.channel) return;
    this.pausedAt = null;
    this.pauseIcon.hidden = true;
    this.stalledAt = null;
    this.catchUpMs = 0;
    this.shifted = true;
    this.lagMs = this.wall() - t;
    const item = this.item;
    const offset = item ? (t - item.start + startsAt(item)) / 1000 : 0;
    const v = this.video;
    // Within the file that's already open, just move along it. Anything else is loaded afresh.
    const open = !this.stale && item && this.np && t >= item.start && t < item.end && v.readyState >= 1 && offset < v.duration;
    if (!open) return void this.refresh();
    clearTimeout(this.timer);
    this.clearOverlays();
    this.stalledAt = this.wall();
    v.hidden = false;
    v.currentTime = offset;
    void v.play().catch(() => {});
    this.timer = window.setTimeout(() => this.refresh(), Math.max(0, item.end - this.now()));
    this.scheduleOverlays(this.np!);
  }

  async tune(channel: ChannelSummary) {
    this.channel = channel;
    // Changing channel rejoins the shared schedule.
    this.lagMs = 0;
    this.catchUpMs = 0;
    this.shifted = false;
    this.stale = true;
    this.pausedAt = null;
    this.pauseIcon.hidden = true;
    this.logo.src = channel.assets.overlayLogo ?? channel.logoUrl ?? '';
    const w = channel.screen.watermark;
    this.logo.className = `logo corner-${w.corner}`;
    this.logo.style.height = `${w.size}%`;
    this.logo.style.opacity = String(w.opacity / 100);
    await this.refresh();
  }

  /** The channel currently tuned. */
  get current() {
    return this.channel;
  }

  get paused() {
    return this.pausedAt !== null;
  }

  stop() {
    this.generation++;
    clearTimeout(this.timer);
    this.clearOverlays();
    this.channel = null;
    this.item = null;
    this.stale = true;
    this.clearVideo();
    this.radio.stop();
    this.stopMusic();
    this.card.replaceChildren();
    this.pausedAt = null;
    this.pauseIcon.hidden = true;
  }

  pause() {
    if (!this.channel || this.paused) return;
    this.pausedAt = this.wall();
    this.shifted = true;
    // Paused while loading: count the wait so far, and leave the rest to the pause.
    if (this.stalledAt !== null) this.lagMs += this.pausedAt - this.stalledAt;
    this.stalledAt = null;
    clearTimeout(this.timer);
    this.clearOverlays();
    this.video.pause();
    this.radio.pause();
    this.music.pause();
    this.pauseIcon.hidden = !this.prefs.pauseIcon;
  }

  resume() {
    if (this.pausedAt === null) return;
    this.lagMs += this.wall() - this.pausedAt;
    this.pausedAt = null;
    this.pauseIcon.hidden = true;
    if (this.stale || !this.item || !this.np) return void this.refresh();
    if (this.inFull() && !this.video.hidden && this.video.readyState < 3) this.stalledAt = this.wall();
    if (!this.video.hidden) void this.video.play().catch(() => {});
    this.radio.resume();
    if (this.music.src) void this.music.play().catch(() => {});
    this.timer = window.setTimeout(() => this.refresh(), Math.max(0, this.item.end - this.now()));
    this.scheduleOverlays(this.np);
  }

  /** Asks the server what's on at this viewer's point and plays it. Called on tune and at the end of every item. */
  private async refresh(skips = 0) {
    const gen = ++this.generation;
    clearTimeout(this.timer);
    this.clearOverlays();
    this.stale = true;
    if (!this.channel || this.paused) return;
    let np: NowPlaying;
    try {
      const t0 = Date.now();
      const at = this.lagMs ? `?at=${Math.round(this.now())}` : '';
      np = await this.opts.api<NowPlaying>(`/api/channels/${this.channel.id}/now${at}`);
      this.skewMs = np.serverTime - (t0 + Date.now()) / 2;
    } catch {
      if (gen === this.generation) this.timer = window.setTimeout(() => this.refresh(), 3000);
      return;
    }
    if (gen !== this.generation || this.paused) return;
    const item = np.item;
    // Skipping: jump to the end of this item and run ahead of the schedule.
    const hidden = item?.jellyfinId && (item.kind === 'programme' || item.kind === 'ad') && !(await this.canSee(item.jellyfinId));
    if (gen !== this.generation || this.paused) return;
    if (item && (hidden || this.prefs.skip.includes(item.kind))) {
      if (skips >= 50) {
        this.showCard(ch_name(this.channel), ['Nothing you can watch here right now']);
        this.timer = window.setTimeout(() => this.refresh(), 60_000);
        return;
      }
      this.lagMs -= item.end - this.now();
      return void this.refresh(skips + 1);
    }
    this.play(np);
  }

  private play(np: NowPlaying) {
    const item = np.item;
    const ch = this.channel!;
    this.item = item;
    this.np = np;
    this.stale = false;
    this.stalledAt = null;
    const next = np.upcoming[0];
    this.catchUp(item);
    // Move on when this item ends; with nothing scheduled, check again when the next thing starts (or in a minute).
    const until = item ? item.end : (next?.start ?? this.now() + 60_000);
    this.timer = window.setTimeout(() => this.refresh(), Math.max(0, until - this.now()));
    const offsetMs = item ? this.now() - item.start + startsAt(item) : 0;
    // Loud ads and idents are turned down to programme level (measured on the server).
    this.video.volume = Math.max(0, Math.min(1, item?.gain ?? 1));

    const radio = ch.kind === 'radio' && item?.kind === 'programme';
    const w = ch.screen.watermark;
    const showLogo = item?.kind === 'programme' || (item?.kind === 'ident' && w.showDuringIdents);
    this.logo.hidden = radio || !showLogo || !(ch.assets.overlayLogo ?? ch.logoUrl) || !this.prefs.watermark;
    if (!radio) this.radio.stop();
    if (item?.kind !== 'bumper' && item?.kind !== 'offline') this.stopMusic();
    switch (item?.kind) {
      case 'programme':
        if (radio) {
          this.clearVideo();
          this.video.hidden = true;
          this.card.hidden = true;
          const url = `${this.opts.jellyfinUrl}/Audio/${item.jellyfinId}/stream?static=true&api_key=${this.opts.token}`;
          this.radio.play(url, offsetMs, ch, label(item));
          break;
        }
      // falls through
      case 'ad': {
        if (this.opts.transcodeFallback && this.badAudio.has(item.jellyfinId!)) {
          // The picture would play without sound: have Jellyfin convert just the audio.
          this.clearVideo();
          this.card.hidden = true;
          this.video.hidden = false;
          if (this.inFull()) this.stalledAt = this.wall();
          void this.fallback(true);
          break;
        }
        const url = `${this.opts.jellyfinUrl}/Videos/${item.jellyfinId}/stream?static=true&api_key=${this.opts.token}`;
        this.playUrl(url, offsetMs);
        break;
      }
      case 'ident':
        this.playUrl(item.mediaUrl!, offsetMs);
        break;
      case 'bumper': {
        const progs = comingUp(np).slice(0, 3);
        this.showCard('Coming up next', progs.map((p) => `${clock(p.start)}  ${label(p)}${p.part?.offsetMs ? ' (continued)' : ''}`), 'bumper');
        this.playMusic(ch.assets.bumperMusic, offsetMs);
        break;
      }
      case 'offline':
        this.showOffline(item);
        break;
      default:
        // Standby filler, or nothing scheduled.
        this.showCard(ch.name, next ? [`We'll be back at ${clock(next.start)}`] : ['Nothing scheduled'], 'standby');
    }
    this.scheduleOverlays(np);
    void this.showSubs();
  }

  /**
   * Wins back time lost to slow-loading ads: the bumper is shortened (keeping at least 3 seconds of it).
   * With no bumper the programme starts a little late, unless the delay has grown past 30 seconds.
   * Going off air drops the delay too.
   */
  private catchUp(item: ScheduleItem | null) {
    if (this.catchUpMs <= 0 || !item) return;
    let skip = 0;
    if (item.kind === 'bumper') skip = Math.min(this.catchUpMs, Math.max(0, item.end - 3000 - this.now()));
    else if (item.kind === 'offline' || (item.kind === 'programme' && this.catchUpMs > 30_000)) skip = this.catchUpMs;
    this.lagMs -= skip;
    this.catchUpMs -= skip;
  }

  /** What this viewer is watching right now (their own point in the schedule). */
  get currentItem(): ScheduleItem | null {
    return this.item;
  }

  /** Subtitles button: off, then each text track of the programme in turn, then off. Returns what to tell the viewer. */
  cycleSubtitles(): string {
    const item = this.item;
    const tracks = item?.kind === 'programme' && item.jellyfinId ? (this.subs.get(item.jellyfinId) ?? []) : [];
    if (!tracks.length) {
      if (this.subLang === null) return 'No subtitles for this programme';
      this.subLang = null;
      void this.showSubs();
      return 'Subtitles off';
    }
    const at = this.subLang === null ? -1 : this.pickSub(tracks);
    const next = tracks[at + 1];
    this.subLang = next ? next.lang : null;
    this.subPick = next ? next.index : null;
    void this.showSubs();
    return next ? `Subtitles: ${next.name}` : 'Subtitles off';
  }

  private subPick: number | null = null;

  /** The track to show: the one last chosen if this programme has it, else the same language, else the first. */
  private pickSub(tracks: { index: number; lang: string }[]): number {
    const exact = tracks.findIndex((t) => t.index === this.subPick && t.lang === this.subLang);
    if (exact >= 0) return exact;
    const lang = tracks.findIndex((t) => t.lang === this.subLang);
    return lang >= 0 ? lang : 0;
  }

  /** Loads the chosen subtitles for the current programme as a WebVTT track (fetched, so no CORS setup is needed). */
  private async showSubs() {
    for (const t of Array.from(this.video.querySelectorAll('track'))) t.remove();
    if (this.subUrl) URL.revokeObjectURL(this.subUrl);
    this.subUrl = null;
    const item = this.item;
    if (this.subLang === null || item?.kind !== 'programme' || !item.jellyfinId) return;
    const tracks = this.subs.get(item.jellyfinId) ?? [];
    if (!tracks.length) return;
    const t = tracks[this.pickSub(tracks)];
    const gen = this.generation;
    try {
      const id = item.jellyfinId;
      const res = await fetch(`${this.opts.jellyfinUrl}/Videos/${id}/${id}/Subtitles/${t.index}/0/Stream.vtt`, {
        headers: { Authorization: this.authHeader() },
      });
      if (!res.ok || gen !== this.generation) return;
      this.subUrl = URL.createObjectURL(new Blob([await res.text()], { type: 'text/vtt' }));
      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.srclang = t.lang;
      track.src = this.subUrl;
      track.default = true;
      this.video.append(track);
      track.track.mode = 'showing';
    } catch {
      // No subtitles this time; the picture carries on.
    }
  }

  // ---- Overlays ----

  private clearOverlays() {
    for (const t of this.overlayTimers) clearTimeout(t);
    this.overlayTimers = [];
    this.strip.hidden = true;
    this.cue.hidden = true;
  }

  /** Shows `el` from `from` until `to` (schedule times), as far as that window is still ahead. */
  private window(el: HTMLElement, from: number, to: number) {
    const now = this.now();
    if (to <= now) return;
    const show = () => (el.hidden = false);
    if (from <= now) show();
    else this.overlayTimers.push(window.setTimeout(show, from - now));
    this.overlayTimers.push(window.setTimeout(() => (el.hidden = true), to - now));
  }

  private scheduleOverlays(np: NowPlaying) {
    const item = np.item;
    const ch = this.channel;
    if (!item || !ch || item.kind !== 'programme') return;
    const s = ch.screen;
    // Before a break in a film, what's next is the same film.
    const nextProg = resumes(item) ? undefined : comingUp(np)[0];
    if (s.overlayBumper.enabled && nextProg) {
      this.strip.replaceChildren(tag('span', 'Next'), tag('strong', label(nextProg)), tag('em', clock(nextProg.start)));
      const from = item.end - s.overlayBumper.secondsBeforeEnd * 1000;
      this.window(this.strip, from, Math.min(item.end, from + s.overlayBumper.showFor * 1000));
    }
    const after = np.upcoming[0];
    if (s.cue.enabled && this.prefs.cueMarks && after && BREAK_KINDS.has(after.kind) && after.start === item.end) {
      const img = s.cue.style === 'image' ? ch.assets.cueImage : undefined;
      this.cue.className = img ? 'cue cue-image' : 'cue cue-ticker';
      this.cue.replaceChildren();
      if (!img) this.cue.append(document.createElement('i'));
      if (img) {
        const i = document.createElement('img');
        i.src = img;
        this.cue.append(i);
      }
      // Just above the channel logo, lined up with its outer edge.
      const w = s.watermark;
      const side = w.corner.endsWith('l') ? 'left' : 'right';
      const st = this.cue.style;
      st.left = st.right = st.top = st.bottom = '';
      st[side] = '4%';
      if (w.corner.startsWith('t')) st.top = '0';
      else st.bottom = `${5 + w.size + 1}%`;
      this.window(this.cue, item.end - s.cue.secondsBeforeEnd * 1000, item.end);
    }
  }

  // ---- Screens ----

  private showOffline(item: ScheduleItem) {
    const ch = this.channel!;
    const o = ch.screen.offline;
    this.clearVideo();
    this.video.hidden = true;
    this.card.hidden = false;
    this.card.className = 'card offline';
    const image = ch.assets.offlineImage;
    if (image) {
      // An uploaded image replaces the whole screen.
      this.card.style.background = `#000 url("${image}") center / cover no-repeat`;
      this.card.replaceChildren();
    } else {
      this.card.style.background = o.background === 'random' ? `hsl(${Math.floor(Math.random() * 360)} 45% 30%)` : o.background;
      this.card.style.color = o.textColour;
      const parts: HTMLElement[] = [];
      if (ch.logoUrl) {
        const img = document.createElement('img');
        img.src = ch.logoUrl;
        parts.push(img);
      }
      parts.push(tag('p', o.message.replace('{time}', clock(item.end))));
      this.card.replaceChildren(...parts);
    }
    this.playMusic(ch.assets.offlineMusic, 0);
  }

  private playMusic(url: string | undefined, offsetMs: number) {
    if (!url) return this.stopMusic();
    if (!this.music.src.endsWith(url)) {
      this.music.src = url;
      this.music.addEventListener('loadedmetadata', () => (this.music.currentTime = (offsetMs / 1000) % (this.music.duration || Infinity)), { once: true });
    }
    void this.music.play().catch(() => {});
  }

  private stopMusic() {
    this.music.pause();
    this.music.removeAttribute('src');
  }

  private playUrl(url: string, offsetMs: number) {
    this.clearVideo();
    if (this.inFull()) this.stalledAt = this.wall();
    this.card.replaceChildren();
    this.card.hidden = true;
    this.video.hidden = false;
    this.video.src = url;
    const gen = this.generation;
    const seek = () => {
      if (gen !== this.generation) return;
      if (offsetMs > 1000) this.video.currentTime = offsetMs / 1000;
      if (!this.paused) void this.video.play().catch(() => {});
    };
    this.video.addEventListener('loadedmetadata', seek, { once: true });
  }

  /** The browser couldn't play the file: ask Jellyfin for an HLS transcode, starting at the right point. */
  private async fallback(audioOnly = false) {
    const item = this.item;
    const gen = this.generation;
    if (!item || this.hls || this.video.hidden) return;
    if (!this.opts.transcodeFallback || !item.jellyfinId || this.transcodeSession) return this.showCard(label(item), ["This can't play right now"]);
    try {
      const res = await fetch(
        `${this.opts.jellyfinUrl}/Items/${item.jellyfinId}/PlaybackInfo?UserId=${this.opts.userId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: this.authHeader() },
          body: JSON.stringify({
            DeviceProfile: TRANSCODE_PROFILE,
            EnableDirectPlay: false,
            // Audio-only problems keep the original video and convert just the sound.
            EnableDirectStream: audioOnly,
            AutoOpenLiveStream: false,
            MaxStreamingBitrate: TRANSCODE_PROFILE.MaxStreamingBitrate,
          }),
        },
      );
      if (!res.ok) throw new Error(`PlaybackInfo ${res.status}`);
      const info = (await res.json()) as { PlaySessionId: string; MediaSources: { TranscodingUrl?: string }[] };
      const path = info.MediaSources[0]?.TranscodingUrl;
      if (!path) throw new Error('No transcoding URL');
      if (gen !== this.generation) return;
      this.transcodeSession = info.PlaySessionId;
      const url = this.opts.jellyfinUrl + path;
      const startSec = Math.max(0, (this.position - item.start + startsAt(item)) / 1000);
      this.video.removeAttribute('src');
      if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
        this.video.src = url;
        this.video.addEventListener(
          'loadedmetadata',
          () => {
            this.video.currentTime = startSec;
            if (!this.paused) void this.video.play().catch(() => {});
          },
          { once: true },
        );
      } else {
        const { default: HlsJs } = await import('hls.js');
        if (gen !== this.generation) return;
        const hls = new HlsJs({ startPosition: startSec });
        this.hls = hls;
        hls.loadSource(url);
        hls.attachMedia(this.video);
        hls.on(HlsJs.Events.MANIFEST_PARSED, () => {
          if (!this.paused) void this.video.play().catch(() => {});
        });
        hls.on(HlsJs.Events.ERROR, (_e, data) => {
          if (data.fatal && gen === this.generation) this.showCard(label(item), ["This can't play right now"]);
        });
      }
    } catch {
      if (gen === this.generation) this.showCard(label(item), ["This can't play right now"]);
    }
  }

  private authHeader() {
    return `MediaBrowser Client="skiibox web", Device="Browser", DeviceId="${DEVICE_ID}", Version="0.1.0", Token="${this.opts.token}"`;
  }

  /** The file ended before its slot did: show black until the next item. */
  private blank() {
    this.stalledAt = null;
    this.video.hidden = true;
  }

  private clearVideo() {
    this.hls?.destroy();
    this.hls = null;
    if (this.transcodeSession) {
      const qs = `deviceId=${DEVICE_ID}&playSessionId=${this.transcodeSession}`;
      void fetch(`${this.opts.jellyfinUrl}/Videos/ActiveEncodings?${qs}`, {
        method: 'DELETE',
        headers: { Authorization: this.authHeader() },
      }).catch(() => {});
      this.transcodeSession = null;
    }
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
  }

  private showCard(title: string, lines: string[], kind: 'bumper' | 'standby' | 'error' = 'error') {
    this.clearVideo();
    this.stalledAt = null;
    this.video.hidden = true;
    this.card.hidden = false;
    this.card.className = `card ${kind}`;
    this.card.style.color = '';
    this.card.style.background = kind === 'standby' ? `hsl(${Math.floor(Math.random() * 360)} 45% 30%)` : '';
    const parts: HTMLElement[] = [];
    if (kind !== 'error' && this.channel?.logoUrl) {
      const img = document.createElement('img');
      img.src = this.channel.logoUrl;
      parts.push(img);
    }
    parts.push(tag('h2', title));
    for (const l of lines) parts.push(tag('p', l));
    this.card.replaceChildren(...parts);
  }
}

/** Where in its file an item starts: later parts of a film split by ad breaks don't start at the beginning. */
const startsAt = (i: ScheduleItem) => i.part?.offsetMs ?? 0;

const ch_name = (c: ChannelSummary | null) => c?.name ?? '';

function tag(name: string, text: string) {
  const e = document.createElement(name);
  e.textContent = text;
  return e;
}

/** What viewers see for a programme: the show's name, or the title of a movie or track. */
export function label(i: ScheduleItem) {
  return i.seriesName || i.title;
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
