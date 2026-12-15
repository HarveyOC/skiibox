// Channel player: plays a skiibox channel's timeline in a <video>, in step with the wall clock.
// DOM-only (no framework) so the webOS client can reuse it.
import type { ChannelSummary, NowPlaying, ScheduleItem } from '@skiibox/shared';
import type Hls from 'hls.js';

export interface PlayerOptions {
  /** Fetches a skiibox API path (with the user's token). */
  api: <T>(path: string) => Promise<T>;
  jellyfinUrl: string;
  token: string;
  userId: string;
  /** Ask Jellyfin for an HLS transcode when a file won't direct-play (web player and Fire TV; webOS stays direct play). */
  transcodeFallback?: boolean;
}

const DEVICE_ID = 'skiibox-web-' + Math.random().toString(36).slice(2);

/** Profile used only when the browser can't direct-play a file: Jellyfin sends H.264/AAC over HLS. */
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

export class ChannelPlayer {
  readonly el: HTMLDivElement;
  private video: HTMLVideoElement;
  private card: HTMLDivElement;
  private logo: HTMLImageElement;
  private channel: ChannelSummary | null = null;
  private item: ScheduleItem | null = null;
  private timer = 0;
  private skewMs = 0;
  private hls: Hls | null = null;
  private transcodeSession: string | null = null;
  private generation = 0;

  constructor(private opts: PlayerOptions) {
    this.el = document.createElement('div');
    this.el.className = 'player';
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.card = document.createElement('div');
    this.card.className = 'card';
    this.logo = document.createElement('img');
    this.logo.className = 'logo';
    this.el.append(this.video, this.card, this.logo);
    this.video.addEventListener('error', () => void this.fallback());
    this.video.addEventListener('ended', () => this.blank());
  }

  /** Server time, corrected for this device's clock. */
  private now() {
    return Date.now() + this.skewMs;
  }

  async tune(channel: ChannelSummary) {
    this.channel = channel;
    this.logo.src = channel.logoUrl ?? '';
    await this.refresh();
  }

  /** The channel currently tuned. */
  get current() {
    return this.channel;
  }

  stop() {
    this.generation++;
    clearTimeout(this.timer);
    this.channel = null;
    this.item = null;
    this.clearVideo();
    this.card.replaceChildren();
  }

  /** Asks the server what's on now and plays it. Called on tune and at the end of every item. */
  private async refresh() {
    const gen = ++this.generation;
    clearTimeout(this.timer);
    if (!this.channel) return;
    let np: NowPlaying;
    try {
      const t0 = Date.now();
      np = await this.opts.api<NowPlaying>(`/api/channels/${this.channel.id}/now`);
      this.skewMs = np.serverTime - (t0 + Date.now()) / 2;
    } catch {
      if (gen === this.generation) this.timer = window.setTimeout(() => this.refresh(), 3000);
      return;
    }
    if (gen !== this.generation) return;
    this.play(np);
  }

  private play(np: NowPlaying) {
    const item = np.item;
    this.item = item;
    const next = np.upcoming[0];
    // Move on when this item ends; with nothing scheduled, check again when the next thing starts (or in a minute).
    const until = item ? item.end : (next?.start ?? this.now() + 60_000);
    this.timer = window.setTimeout(() => this.refresh(), Math.max(0, until - this.now()));
    const offsetMs = item ? this.now() - item.start : 0;

    this.logo.hidden = !(item?.kind === 'programme' && this.channel?.logoUrl);
    switch (item?.kind) {
      case 'programme':
      case 'ad': {
        const url = `${this.opts.jellyfinUrl}/Videos/${item.jellyfinId}/stream?static=true&api_key=${this.opts.token}`;
        this.playUrl(url, offsetMs);
        break;
      }
      case 'ident':
        this.playUrl(item.mediaUrl!, offsetMs);
        break;
      case 'bumper': {
        const progs = np.upcoming.filter((i) => i.kind === 'programme').slice(0, 3);
        this.showCard(
          'Coming up next',
          progs.map((p) => `${clock(p.start)}  ${label(p)}`),
        );
        break;
      }
      default:
        // Standby filler, or nothing scheduled.
        this.showCard(this.channel?.name ?? '', next ? [`We'll be back at ${clock(next.start)}`] : ['Nothing scheduled'], true);
    }
  }

  private playUrl(url: string, offsetMs: number) {
    this.clearVideo();
    this.card.replaceChildren();
    this.card.hidden = true;
    this.video.hidden = false;
    this.video.src = url;
    const gen = this.generation;
    const seek = () => {
      if (gen !== this.generation) return;
      if (offsetMs > 1000) this.video.currentTime = offsetMs / 1000;
      void this.video.play().catch(() => {});
    };
    this.video.addEventListener('loadedmetadata', seek, { once: true });
  }

  /** The browser couldn't play the file: ask Jellyfin for an HLS transcode, starting at the right point. */
  private async fallback() {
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
            EnableDirectStream: false,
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
      const startSec = Math.max(0, (this.now() - item.start) / 1000);
      this.video.removeAttribute('src');
      if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
        this.video.src = url;
        this.video.addEventListener(
          'loadedmetadata',
          () => {
            this.video.currentTime = startSec;
            void this.video.play().catch(() => {});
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
        hls.on(HlsJs.Events.MANIFEST_PARSED, () => void this.video.play().catch(() => {}));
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

  private showCard(title: string, lines: string[], standby = false) {
    this.clearVideo();
    this.video.hidden = true;
    this.card.hidden = false;
    this.card.style.background = standby ? `hsl(${Math.floor(Math.random() * 360)} 45% 30%)` : '';
    const parts: HTMLElement[] = [];
    if (standby && this.channel?.logoUrl) {
      const img = document.createElement('img');
      img.src = this.channel.logoUrl;
      parts.push(img);
    }
    const h = document.createElement('h2');
    h.textContent = title;
    parts.push(h);
    for (const l of lines) {
      const p = document.createElement('p');
      p.textContent = l;
      parts.push(p);
    }
    this.card.replaceChildren(...parts);
  }
}

export function label(i: ScheduleItem) {
  if (!i.seriesName) return i.title;
  const se = i.season != null && i.episode != null ? ` S${i.season}E${i.episode}` : '';
  return `${i.seriesName}${se}: ${i.title}`;
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
