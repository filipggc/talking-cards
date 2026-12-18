import type { RoomSnapshot } from "../domain/snapshot.ts";

// What this browser remembers about an online table. Nothing here is shared:
//   localStorage   "tc-room"            which table to return to after a refresh
//                                       (room id and closing time, removed on leave/close)
//   sessionStorage "tc-invite:<room>"   the invite link, for the person handling
//                                       invites, in the tab that created it only
// The guest sign-in itself is kept by the Supabase client under "tc-guest".

const ROOM_KEY = "tc-room";
const inviteKey = (roomId: string) => `tc-invite:${roomId}`;

export function rememberRoom(s: RoomSnapshot) {
  try {
    localStorage.setItem(ROOM_KEY, JSON.stringify({ roomId: s.roomId, expiresAt: s.expiresAt }));
  } catch {
    /* storage may be unavailable; a refresh then needs the invite link again */
  }
}

export function savedRoom(): { roomId: string; expiresAt: string | null } | null {
  try {
    const raw = localStorage.getItem(ROOM_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { roomId?: unknown; expiresAt?: unknown };
    if (typeof v.roomId !== "string" || !/^[0-9a-f-]{36}$/.test(v.roomId)) return null;
    const expiresAt = typeof v.expiresAt === "string" ? v.expiresAt : null;
    if (expiresAt && Date.parse(expiresAt) <= Date.now()) {
      localStorage.removeItem(ROOM_KEY);
      return null;
    }
    return { roomId: v.roomId, expiresAt };
  } catch {
    return null;
  }
}

export const hasSavedRoom = () => savedRoom() !== null;

export function forgetRoom(roomId?: string) {
  try {
    localStorage.removeItem(ROOM_KEY);
    if (roomId) sessionStorage.removeItem(inviteKey(roomId));
  } catch {
    /* nothing to forget */
  }
}

export function storeInvite(roomId: string, token: string) {
  try {
    sessionStorage.setItem(inviteKey(roomId), token);
  } catch {
    /* the host can always create a new link */
  }
}

export function readInvite(roomId: string): string | null {
  try {
    return sessionStorage.getItem(inviteKey(roomId));
  } catch {
    return null;
  }
}

export function inviteUrl(token: string): string {
  return `${location.origin}${location.pathname}#join=${token}`;
}

/** Reads an invite token from "#join=…" or a pasted link: 20–64 URL-safe characters. */
export function parseInvite(text: string): string | null {
  const m = text.trim().match(/(?:#join=|^)([A-Za-z0-9_-]{20,64})$/);
  return m ? m[1] : null;
}
