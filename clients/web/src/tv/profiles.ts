// People signed in on this TV. Kept on the device only; their settings and favourites live on the server.
import type { Session } from '../api';

const STORE = 'skiibox.tv.profiles';
const PICK = 'skiibox.tv.pickProfile';

export interface Profile extends Session {
  /** Optional 4-digit PIN. Keeps people out of each other's profiles on the TV; it isn't encryption. */
  pin?: string;
}

export function profiles(): Profile[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '[]') as Profile[];
  } catch {
    return [];
  }
}

const save = (list: Profile[]) => localStorage.setItem(STORE, JSON.stringify(list));

/** Adds a signed-in person, or updates their sign-in and keeps their PIN. */
export function remember({ token, user }: Session) {
  const list = profiles();
  const known = list.find((p) => p.user.id === user.id);
  if (known) Object.assign(known, { token, user });
  else list.push({ token, user });
  save(list);
}

export function forget(userId: string) {
  save(profiles().filter((p) => p.user.id !== userId));
}

export const pinOf = (userId: string) => profiles().find((p) => p.user.id === userId)?.pin;

export function setPin(userId: string, pin: string | undefined) {
  save(profiles().map((p) => (p.user.id === userId ? { ...p, pin } : p)));
}

/** Restarts the page on the "Who's watching?" screen. */
export function switchProfile() {
  sessionStorage.setItem(PICK, '1');
  location.reload();
}

/** True once after switchProfile(). */
export function switching(): boolean {
  const on = sessionStorage.getItem(PICK) !== null;
  sessionStorage.removeItem(PICK);
  return on;
}
