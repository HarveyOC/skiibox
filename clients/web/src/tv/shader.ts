// Animated background for the modern theme: slow flowing light on a dark "water plane", after
// Harvey's ShaderGradient preset (waterPlane, grain on). Our own small WebGL1 shader, because the
// ShaderGradient package needs React and three.js. Drawn at low resolution and 30 fps, and only while
// something is showing it, so the TV's GPU stays free for video.

const VERT = `attribute vec2 p; varying vec2 uv; void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision mediump float;
varying vec2 uv;
uniform float t;
uniform vec2 res;
uniform vec3 c1, c2, c3;

vec3 hash3(vec2 p) { return fract(sin(vec3(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)), dot(p, vec2(419.2, 371.9)))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash3(i).x, b = hash3(i + vec2(1.0, 0.0)).x, c = hash3(i + vec2(0.0, 1.0)).x, d = hash3(i + vec2(1.0, 1.0)).x;
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return v;
}

void main() {
  // Rotated, tilted plane: rotation -60 degrees, seen from a low angle.
  vec2 q = (uv - 0.5) * vec2(res.x / res.y, 1.0);
  float r = -1.047;
  q = mat2(cos(r), -sin(r), sin(r), cos(r)) * q;
  q.y /= 0.65 + 0.35 * (uv.y);
  float s = t * 0.05;
  // Domain-warped flow, density 1.5.
  vec2 w = vec2(fbm(q * 1.5 + vec2(s, -s)), fbm(q * 1.5 + vec2(-s * 0.7, s * 1.3) + 4.0));
  float h = fbm(q * 1.5 + 2.2 * w + vec2(s * 0.5, 0.0));
  // Colour bands: deep base, cool grey-blue, violet light.
  vec3 col = mix(c3, c1, smoothstep(0.35, 0.75, h) * 0.8);
  col = mix(col, c2, smoothstep(0.62, 0.9, h + 0.2 * w.x) * 0.85);
  // Soft sheen where the surface turns towards the light.
  float e = 0.01;
  float hx = fbm((q + vec2(e, 0.0)) * 1.5 + 2.2 * w) - fbm((q - vec2(e, 0.0)) * 1.5 + 2.2 * w);
  col += 0.18 * smoothstep(0.0, 0.03, hx) * c2;
  // Vignette towards the edges keeps text readable.
  col *= 0.85 - 0.55 * length(uv - vec2(0.6, 0.55));
  gl_FragColor = vec4(col, 1.0);
}`;

function cssColour(name: string, fallback: string): [number, number, number] {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  const m = /^#?([0-9a-f]{6})$/i.exec(v);
  const n = parseInt(m ? m[1] : fallback.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class ShaderBackground {
  readonly el = document.createElement('div');
  private canvas = document.createElement('canvas');
  private gl: WebGLRenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private raf = 0;
  private last = 0;
  private t0 = performance.now();
  private running = false;

  constructor() {
    this.el.className = 'shader-bg';
    const grain = Object.assign(document.createElement('div'), { className: 'grain' });
    grain.style.backgroundImage = `url(${grainTile()})`;
    this.el.append(this.canvas, grain);
    // Low resolution: the picture is soft anyway, and it keeps the GPU cost tiny.
    this.canvas.width = 384;
    this.canvas.height = 216;
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.fail();
    });
  }

  /** Draws continuously, or one still frame when motion is reduced. */
  start(still: boolean) {
    if (!this.gl && !this.init()) return this.fail();
    this.setColours();
    cancelAnimationFrame(this.raf);
    this.running = !still;
    if (still) return this.draw(8_000);
    const loop = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      if (now - this.last < 33) return; // 30 fps
      this.last = now;
      this.draw(8_000 + (now - this.t0));
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private fail() {
    this.stop();
    this.el.classList.add('fallback');
  }

  private init(): boolean {
    const gl = this.canvas.getContext('webgl', { antialias: false, depth: false, alpha: false, powerPreference: 'low-power' });
    if (!gl) return false;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'p');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform2f(gl.getUniformLocation(prog, 'res'), this.canvas.width, this.canvas.height);
    this.gl = gl;
    this.prog = prog;
    return true;
  }

  /** Theme colours: panel and focus for the light, background for the deep base. */
  private setColours() {
    const gl = this.gl!;
    const set = (u: string, c: [number, number, number]) => gl.uniform3f(gl.getUniformLocation(this.prog!, u), c[0], c[1], c[2]);
    set('c1', cssColour('--panel', '#606080'));
    set('c2', cssColour('--focus', '#8d7dca'));
    set('c3', cssColour('--bg', '#212121'));
  }

  private draw(ms: number) {
    const gl = this.gl;
    if (!gl) return;
    gl.uniform1f(gl.getUniformLocation(this.prog!, 't'), ms / 1000);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

/** A small tile of film grain, made once. */
export function grainTile(): string {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}
