import { useSyncExternalStore } from "react";

// Tiny external stores for viewer-only state. Nothing here is shared with
// other people or saved: it lasts as long as the tab.

function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T | ((prev: T) => T)) {
      value = typeof next === "function" ? (next as (prev: T) => T)(value) : next;
      for (const l of listeners) l();
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

export interface Prefs {
  sound: boolean;
  reduceMotion: boolean;
  /** "Stay with this": enlarge the card and quiet the screen (this viewer only). */
  focus: boolean;
  settingsOpen: boolean;
  inviteOpen: boolean;
}

export const prefs = store<Prefs>({ sound: false, reduceMotion: false, focus: false, settingsOpen: false, inviteOpen: false });
export const usePrefs = () => useSyncExternalStore(prefs.subscribe, prefs.get);

export interface Toast {
  id: number;
  text: string;
  intent: "info" | "error";
}
export const toasts = store<Toast[]>([]);
export const useToasts = () => useSyncExternalStore(toasts.subscribe, toasts.get);
let toastId = 0;
export function toast(text: string, intent: Toast["intent"] = "info") {
  const id = ++toastId;
  toasts.set((list) => [...list.slice(-2), { id, text, intent }]);
  window.setTimeout(() => toasts.set((list) => list.filter((t) => t.id !== id)), 5000);
}

/** Polite screen-reader announcements; repeated text still re-announces. */
export const announcer = store<{ text: string; n: number }>({ text: "", n: 0 });
export const useAnnouncement = () => useSyncExternalStore(announcer.subscribe, announcer.get);
export const announce = (text: string) => announcer.set((a) => ({ text, n: a.n + 1 }));
