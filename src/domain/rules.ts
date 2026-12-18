import { cards, decks } from "./content.ts";
import type { Card, DeckId, Level, Playfulness } from "./types.ts";

// Pure table rules. Screen-share mode runs them in the browser; online rooms
// run the same rules in SQL (supabase/migrations). Keep both in step: the
// eligibility constants below are mirrored in tc_private.weight() and the
// cards.curiosity flag, and tests/unit/sql.test.ts checks the mirror.

export interface DrawSettings {
  depthCap: Level;
  playfulness: Playfulness;
}

export interface Pool {
  decks: DeckId[];
  /** Stage-level ceiling (Arrival stays light). */
  maxDepth?: Level;
}

export type Rng = () => number;

/**
 * Playfulness is a preference, not a depth filter: it weights the draw by a
 * card's disruption (1 familiar, 2 playful, 3 script-breaking). Gentle leaves
 * out disruption-3 cards entirely.
 */
export const PLAYFULNESS_WEIGHTS: Record<Playfulness, [number, number, number]> = {
  gentle: [3, 1, 0],
  mixed: [1, 1, 1],
  experimental: [1, 2, 4],
};

export const weightOf = (card: Pick<Card, "disruption">, playfulness: Playfulness) =>
  PLAYFULNESS_WEIGHTS[playfulness][card.disruption - 1];

/** Public curiosity choices never use sensitive material (depth 3 or The Unspoken). */
export const curiosityEligible = (card: Pick<Card, "depth" | "deck">) => card.depth <= 2 && card.deck !== "the-unspoken";

export function allows(card: Card, s: DrawSettings, maxDepth: Level = 3): boolean {
  return card.depth <= Math.min(s.depthCap, maxDepth) && weightOf(card, s.playfulness) > 0;
}

export function poolCards(pool: Pool, s: DrawSettings): Card[] {
  return cards.filter((c) => pool.decks.includes(c.deck) && allows(c, s, pool.maxDepth));
}

export function deckStatus(deck: DeckId, s: DrawSettings, used: ReadonlySet<string>) {
  const eligible = poolCards({ decks: [deck] }, s);
  return { total: eligible.length, left: eligible.filter((c) => !used.has(c.id)).length };
}

export function allDeckStatus(s: DrawSettings, used: ReadonlySet<string>): Record<DeckId, { total: number; left: number }> {
  return Object.fromEntries(decks.map((d) => [d.id, deckStatus(d.id, s, used)])) as Record<
    DeckId,
    { total: number; left: number }
  >;
}

export function pickWeighted<T>(items: T[], weight: (t: T) => number, rng: Rng = Math.random): T | undefined {
  const total = items.reduce((sum, t) => sum + weight(t), 0);
  if (total <= 0) return undefined;
  let r = rng() * total;
  for (const t of items) {
    r -= weight(t);
    if (r < 0) return t;
  }
  return items[items.length - 1];
}

/** An unused eligible card from the pool, or undefined when the pool is spent. */
export function drawFrom(pool: Pool, s: DrawSettings, used: ReadonlySet<string>, rng: Rng = Math.random) {
  const open = poolCards(pool, s).filter((c) => !used.has(c.id));
  return pickWeighted(open, (c) => weightOf(c, s.playfulness), rng);
}

/** Three face-down choices, from different decks where possible. */
export function curiosityTrio(s: DrawSettings, used: ReadonlySet<string>, rng: Rng = Math.random): Card[] {
  const pool = cards.filter((c) => curiosityEligible(c) && allows(c, s) && !used.has(c.id));
  const picked: Card[] = [];
  while (picked.length < 3 && pool.length) {
    const fresh = pool.filter((c) => !picked.some((p) => p.deck === c.deck));
    const next = pickWeighted(fresh.length ? fresh : pool, (c) => weightOf(c, s.playfulness), rng);
    if (!next) break;
    picked.push(next);
    pool.splice(pool.indexOf(next), 1);
  }
  return picked;
}

export const pairKey = (a: string, b: string) => [a, b].sort().join("|");

/** A random pair, avoiding pairings already drawn this session when possible. */
export function pickPair(ids: string[], history: string[], rng: Rng = Math.random): [string, string] | undefined {
  if (ids.length < 2) return undefined;
  const all: [string, string][] = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) all.push([ids[i], ids[j]]);
  const fresh = all.filter(([a, b]) => !history.includes(pairKey(a, b)));
  const last = history[history.length - 1];
  const notLast = all.filter(([a, b]) => pairKey(a, b) !== last);
  const options = fresh.length ? fresh : notLast.length ? notLast : all;
  const [a, b] = options[Math.floor(rng() * options.length)];
  return rng() < 0.5 ? [a, b] : [b, a];
}

/** Next unused item, cycling once everything has been seen. */
export function pickUnused<T extends { id: string }>(items: T[], used: string[], rng: Rng = Math.random): T {
  const open = items.filter((i) => !used.includes(i.id));
  const from = open.length ? open : items;
  return from[Math.floor(rng() * from.length)];
}

/** Most-chosen option; ties are broken by chance. With no choices, any option. */
export function tally(votes: (number | null)[], optionCount: number, rng: Rng = Math.random) {
  const counts = Array.from({ length: optionCount }, () => 0);
  for (const v of votes) if (v !== null && v >= 0 && v < optionCount) counts[v] += 1;
  const best = Math.max(...counts);
  const tied = counts.map((n, i) => (n === best ? i : -1)).filter((i) => i >= 0);
  return { counts, chosen: tied[Math.floor(rng() * tied.length)], tieBroken: tied.length > 1 };
}

// Twelve stable seat slots; people keep their slot as others join or leave.
// Slot 0 is the left end of the table; the filling order keeps any group spread
// out, and two people always sit opposite each other.
export const SEAT_ORDER = [0, 6, 3, 9, 1, 7, 4, 10, 2, 8, 5, 11] as const;
export const MAX_PEOPLE = SEAT_ORDER.length;
export const seatAngle = (slot: number) => ((180 + slot * 30) * Math.PI) / 180;
export const nextSeat = (taken: number[]) => SEAT_ORDER.find((s) => !taken.includes(s));

/** Display names: trimmed, whitespace collapsed, 1–24 visible characters, no control characters. */
export function cleanName(raw: string): { ok: true; name: string } | { ok: false; reason: "empty" | "long" | "invalid" } {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, reason: "empty" };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/.test(name)) return { ok: false, reason: "invalid" };
  if (Array.from(name).length > 24) return { ok: false, reason: "long" };
  return { ok: true, name };
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const first = Array.from(words[0])[0] ?? "";
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? "") : "";
  return (first + last).toUpperCase();
}
