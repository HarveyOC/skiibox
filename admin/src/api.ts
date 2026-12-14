import type { AuthUser, LoginResponse } from '@skiibox/shared';

const TOKEN_KEY = 'skiibox.token';
const USER_KEY = 'skiibox.user';

export function session(): { token: string; user: AuthUser } | null {
  const token = localStorage.getItem(TOKEN_KEY);
  const user = localStorage.getItem(USER_KEY);
  return token && user ? { token, user: JSON.parse(user) } : null;
}

export function signOut() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  location.hash = '';
  location.reload();
}

export async function login(username: string, password: string): Promise<LoginResponse> {
  const r = await api<LoginResponse>('POST', '/api/auth/login', { username, password }, false);
  localStorage.setItem(TOKEN_KEY, r.token);
  localStorage.setItem(USER_KEY, JSON.stringify(r.user));
  return r;
}

export async function api<T>(method: string, url: string, body?: unknown, auth = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (auth) headers.Authorization = `Bearer ${localStorage.getItem(TOKEN_KEY) ?? ''}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(url, { method, headers, body: payload });
  if (res.status === 401 && auth) signOut();
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? `Request failed (${res.status})`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export function upload<T>(url: string, file: File): Promise<T> {
  const fd = new FormData();
  fd.append('file', file);
  return api<T>('POST', url, fd);
}
