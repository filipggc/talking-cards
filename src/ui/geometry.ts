// Where a drawn card should fly in from: the offset of the clicked control from
// the centre of the table. Cosmetic only; state never depends on it. Cards
// that someone else drew arrive from just below the centre.

export type Origin = { x: number; y: number } | null;

let centerEl: HTMLElement | null = null;
let pending: { origin: Origin; at: number } | null = null;

export function registerTableCenter(el: HTMLElement | null) {
  centerEl = el;
}

export function originFrom(el: Element | null | undefined): Origin {
  if (!el || !centerEl) return null;
  const a = el.getBoundingClientRect();
  const b = centerEl.getBoundingClientRect();
  return {
    x: Math.round(a.left + a.width / 2 - (b.left + b.width / 2)),
    y: Math.round(a.top + a.height / 2 - (b.top + b.height / 2)),
  };
}

/** Remember where this viewer's own action started, for the next card that lands. */
export function aimNextCard(el: Element | null | undefined) {
  pending = { origin: originFrom(el), at: Date.now() };
}

let last: { seq: number; origin: Origin } | null = null;

/** The origin for the object that arrived with this seq (stable across re-renders). */
export function originForSeq(seq: number): Origin {
  if (last?.seq === seq) return last.origin;
  const p = pending;
  pending = null;
  last = { seq, origin: p && Date.now() - p.at < 4000 ? p.origin : null };
  return last.origin;
}
