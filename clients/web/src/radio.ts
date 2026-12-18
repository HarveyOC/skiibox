import type { ChannelSummary } from '@skiibox/shared';

/**
 * Radio: plays audio and shows a visualiser that reacts to it, or a fixed image.
 * If the TV won't let the page read the audio, it falls back to the logo and track name.
 */
export class Radio {
  readonly el: HTMLDivElement;
  private audio: HTMLAudioElement | null = null;
  private canvas: HTMLCanvasElement;
  private art: HTMLImageElement;
  private title: HTMLParagraphElement;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private frame = 0;
  private gen = 0;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'radio';
    this.el.hidden = true;
    this.canvas = document.createElement('canvas');
    this.art = document.createElement('img');
    this.title = document.createElement('p');
    this.el.append(this.canvas, this.art, this.title);
  }

  play(url: string, offsetMs: number, channel: ChannelSummary, title: string) {
    this.stop();
    const gen = ++this.gen;
    this.el.hidden = false;
    this.title.textContent = title;
    const image = channel.radioDisplay === 'image' ? (channel.assets.radioImage ?? channel.logoUrl) : channel.logoUrl;
    this.art.src = image ?? '';
    this.art.hidden = !image;
    this.el.classList.toggle('full', channel.radioDisplay === 'image' && !!channel.assets.radioImage);
    const wantVisualiser = channel.radioDisplay === 'visualiser' && typeof AudioContext !== 'undefined';
    this.canvas.hidden = true;

    const start = (visual: boolean) => {
      const a = new Audio();
      this.audio = a;
      if (visual) a.crossOrigin = 'anonymous';
      a.src = url;
      a.addEventListener(
        'loadedmetadata',
        () => {
          if (gen !== this.gen) return;
          if (offsetMs > 1000) a.currentTime = offsetMs / 1000;
          void a.play().catch(() => {});
        },
        { once: true },
      );
      a.addEventListener('error', () => {
        // Usually the server refused the cross-origin request: play it plainly with the static screen.
        if (gen === this.gen && visual) {
          this.analyser = null;
          this.canvas.hidden = true;
          this.art.classList.remove('small');
          a.removeAttribute('src');
          start(false);
        }
      });
      if (visual) this.visualise(a, gen, () => start(false));
    };
    start(wantVisualiser);
  }

  private visualise(a: HTMLAudioElement, gen: number, giveUp: () => void) {
    try {
      this.ctx ??= new AudioContext();
      const src = this.ctx.createMediaElementSource(a);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      src.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      void this.ctx.resume();
    } catch {
      return;
    }
    this.canvas.hidden = false;
    this.art.classList.add('small');
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    let heard = false;
    const started = performance.now();
    const draw = () => {
      if (gen !== this.gen || !this.analyser) return;
      this.analyser.getByteFrequencyData(data);
      if (data.some((v) => v > 0)) heard = true;
      // Nothing to read after a few seconds of playback: the TV blocks it, so fall back.
      if (!heard && !a.paused && performance.now() - started > 4000) {
        this.canvas.hidden = true;
        this.art.classList.remove('small');
        a.pause();
        a.removeAttribute('src');
        this.audio = null;
        giveUp();
        return;
      }
      const c = this.canvas;
      c.width = c.clientWidth;
      c.height = c.clientHeight;
      const g = c.getContext('2d')!;
      const n = data.length;
      const w = c.width / n;
      for (let i = 0; i < n; i++) {
        const h = (data[i] / 255) * c.height;
        g.fillStyle = `hsl(${200 + (i / n) * 120} 80% 60%)`;
        g.fillRect(i * w + 1, c.height - h, w - 2, h);
      }
      this.frame = requestAnimationFrame(draw);
    };
    this.frame = requestAnimationFrame(draw);
  }

  pause() {
    this.audio?.pause();
  }

  resume() {
    void this.audio?.play().catch(() => {});
  }

  stop() {
    this.gen++;
    cancelAnimationFrame(this.frame);
    this.analyser = null;
    this.art.classList.remove('small');
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
      this.audio = null;
    }
    this.el.hidden = true;
  }
}
