import type { AuthUser, LoginResponse } from '@skiibox/shared';

// Same keys as the admin UI, so signing in to one signs in to both.
const TOKEN_KEY = 'skiibox.token';
const USER_KEY = 'skiibox.user';

export interface Session {
  token: string;
  user: AuthUser;
}

export function session(): Session | null {
  const token = localStorage.getItem(TOKEN_KEY);
  const user = localStorage.getItem(USER_KEY);
  return token && user ? { token, user: JSON.parse(user) } : null;
}

export function signOut() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  location.reload();
}

export async function login(username: string, password: string): Promise<Session> {
  const r = await api<LoginResponse>('POST', '/api/auth/login', { username, password }, false);
  localStorage.setItem(TOKEN_KEY, r.token);
  localStorage.setItem(USER_KEY, JSON.stringify(r.user));
  return r;
}

export async function api<T>(method: string, url: string, body?: unknown, auth = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (auth) headers.Authorization = `Bearer ${localStorage.getItem(TOKEN_KEY) ?? ''}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 401 && auth) signOut();
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? `Request failed (${res.status})`);
  }
  return res.json();
}
