// Phone remote: pair with a TV by code, then send key presses to it through skiibox.
import './remote.css';

const root = document.getElementById('root')!;
const STORE = 'skiibox.remote';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const e: HTMLElementTagNameMap[K] = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw Object.assign(new Error(err.error ?? `Request failed (${res.status})`), { status: res.status });
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

function showPair(message = '') {
  const code = new URLSearchParams(location.search).get('code') ?? '';
  const input = el('input', { inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 7, placeholder: '123 456', value: code });
  const err = el('div', { className: 'error' }, message);
  const form = el('form', { className: 'pair' }, el('h1', {}, 'skiibox remote'), el('p', {}, 'Enter the code shown on the TV.'), input, err, el('button', {}, 'Pair'));
  form.onsubmit = async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      const { remote } = await post<{ remote: string }>('/api/remote/join', { code: input.value });
      localStorage.setItem(STORE, remote);
      history.replaceState(null, '', location.pathname);
      showRemote(remote);
    } catch (ex) {
      err.textContent = (ex as Error).message;
    }
  };
  root.replaceChildren(form);
  // Came from the QR code: pair straight away.
  if (code && !message) form.requestSubmit();
}

function showRemote(remote: string) {
  const status = el('div', { className: 'status' });
  const send = async (key: string, digit?: number) => {
    navigator.vibrate?.(15);
    try {
      await post('/api/remote/send', { remote, key, digit });
      status.textContent = '';
    } catch (ex) {
      if ((ex as { status?: number }).status === 404) {
        localStorage.removeItem(STORE);
        return showPair((ex as Error).message);
      }
      status.textContent = (ex as Error).message;
    }
  };
  const btn = (label: string, key: string, cls = '', digit?: number) => {
    const b = el('button', { className: cls }, label);
    b.onclick = () => void send(key, digit);
    return b;
  };
  const pad = el('div', { className: 'dpad' }, el('span'), btn('▲', 'up'), el('span'), btn('◀', 'left'), btn('OK', 'ok', 'ok'), btn('▶', 'right'), el('span'), btn('▼', 'down'), el('span'));
  const row = el('div', { className: 'row' }, btn('Back', 'back'), btn('Guide', 'guide'));
  const play = el('div', { className: 'row' }, btn('⏪\uFE0E', 'rewind'), btn('⏯\uFE0E', 'playpause'), btn('⏩\uFE0E', 'forward'));
  const ch = el('div', { className: 'row' }, btn('CH −', 'chdown'), btn('CH +', 'chup'));
  const colours = el('div', { className: 'row colours' }, btn('', 'red', 'red'), btn('', 'green', 'green'), btn('', 'yellow', 'yellow'), btn('★', 'blue', 'blue'));
  const nums = el('div', { className: 'nums' }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => btn(String(n), 'digit', '', n)), el('span'), btn('0', 'digit', '', 0), el('span'));
  const unpair = el('button', { className: 'link' }, 'Unpair');
  unpair.onclick = () => {
    localStorage.removeItem(STORE);
    showPair();
  };
  root.replaceChildren(el('div', { className: 'remote' }, pad, row, play, ch, colours, nums, status, unpair));
}

const saved = localStorage.getItem(STORE);
if (saved && !new URLSearchParams(location.search).get('code')) showRemote(saved);
else showPair();
