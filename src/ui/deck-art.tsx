import { useId, type ReactNode } from "react";
import {
  ArrowLeftRight,
  Eye,
  Laugh,
  MessageCircleDashed,
  Rabbit,
  Telescope,
  VenetianMask,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import { deckById } from "../domain/content.ts";
import type { DeckId } from "../domain/types.ts";

export const deckIcons: Record<DeckId, LucideIcon> = {
  "lets-laugh": Laugh,
  "behind-the-mask": VenetianMask,
  "the-unspoken": MessageCircleDashed,
  "through-your-eyes": Eye,
  "lets-disagree": ArrowLeftRight,
  "what-if": Telescope,
  "down-the-rabbit-hole": Rabbit,
  wildcards: WandSparkles,
};

/** Solid band colour per deck (the Wildcards back is a gradient). */
export const bandColor = (deck: DeckId) => (deck === "wildcards" ? "#4a2a7a" : deckById[deck].color);

// One original pattern per deck, so decks are recognisable without colour.
const PATTERNS: Record<DeckId, { w: number; h: number; transform?: string; draw: (t: string) => ReactNode }> = {
  "lets-laugh": {
    w: 36,
    h: 36,
    draw: (t) => (
      <g opacity="0.6">
        <circle cx="7" cy="8" r="3" fill={t} />
        <path d="M22 4l6 10H16z" fill="none" stroke={t} strokeWidth="2" strokeLinejoin="round" />
        <rect x="20" y="22" width="7" height="7" rx="1.5" transform="rotate(20 23.5 25.5)" fill={t} />
        <path d="M3 28q3-4 6 0t6 0" fill="none" stroke={t} strokeWidth="2" strokeLinecap="round" />
      </g>
    ),
  },
  "behind-the-mask": {
    w: 44,
    h: 22,
    draw: (t) => (
      <g fill="none" stroke={t} strokeWidth="1.5" opacity="0.55">
        <path d="M0 17C11 5 33 5 44 17" />
        <path d="M-22 6C-11 -6 11 -6 22 6M22 6C33 -6 55 -6 66 6" opacity="0.6" />
      </g>
    ),
  },
  "the-unspoken": {
    w: 24,
    h: 24,
    draw: (t) => <circle cx="12" cy="12" r="1.4" fill={t} opacity="0.65" />,
  },
  "through-your-eyes": {
    w: 40,
    h: 40,
    draw: (t) => (
      <g fill="none" stroke={t} strokeWidth="1.5" opacity="0.5">
        <circle cx="15" cy="20" r="10" />
        <circle cx="25" cy="20" r="10" />
      </g>
    ),
  },
  "lets-disagree": {
    w: 32,
    h: 32,
    draw: (t) => (
      <g>
        <path d="M0 0H32L0 32Z" fill={t} opacity="0.22" />
        <path d="M18 25L24 13L30 25Z" fill="none" stroke={t} strokeWidth="1.5" opacity="0.6" />
      </g>
    ),
  },
  "what-if": {
    w: 64,
    h: 64,
    draw: (t) => (
      <g fill="none" stroke={t} strokeWidth="1.5" opacity="0.45">
        {[16, 32, 48, 64].map((r) => (
          <path key={r} d={`M0 ${64 - r}A${r} ${r} 0 0 1 ${r} 64`} />
        ))}
      </g>
    ),
  },
  "down-the-rabbit-hole": {
    w: 40,
    h: 40,
    draw: (t) => (
      <g fill="none" stroke={t} strokeWidth="1.5" opacity="0.5">
        <circle cx="20" cy="20" r="4" />
        <circle cx="21" cy="19" r="9" />
        <circle cx="22.5" cy="17.5" r="14.5" />
      </g>
    ),
  },
  wildcards: {
    w: 14,
    h: 14,
    transform: "rotate(45)",
    draw: (t) => (
      <g>
        <rect width="3" height="14" fill={t} opacity="0.45" />
        <rect x="7.5" width="1.5" height="14" fill="#9edbd3" opacity="0.4" />
      </g>
    ),
  },
};

/** The patterned back of a card from this deck; fills its positioned parent. */
export function DeckBack({ deck }: { deck: DeckId }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const d = deckById[deck];
  const p = PATTERNS[deck];
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
    >
      <defs>
        {deck === "wildcards" && (
          <linearGradient id={`g${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#4a2a7a" />
            <stop offset="0.5" stopColor="#1d5a6b" />
            <stop offset="1" stopColor="#7a2e4f" />
          </linearGradient>
        )}
        <pattern id={`p${uid}`} width={p.w} height={p.h} patternUnits="userSpaceOnUse" patternTransform={p.transform}>
          {p.draw(d.tint)}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={deck === "wildcards" ? `url(#g${uid})` : d.color} />
      <rect width="100%" height="100%" fill={`url(#p${uid})`} />
    </svg>
  );
}

/** Ivory medallion with the deck icon, used on card backs. */
export function DeckEmblem({ deck, size = 44, className }: { deck: DeckId; size?: number; className?: string }) {
  const Icon = deckIcons[deck];
  return (
    <span className={`emblem ${className ?? ""}`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon style={{ color: deckById[deck].color, width: size * 0.46, height: size * 0.46 }} strokeWidth={1.75} />
    </span>
  );
}

/** "● Deck name" label at the top of an ivory card. */
export function DeckLabel({ deck, text, icon }: { deck: DeckId; text?: string; icon?: LucideIcon }) {
  const d = deckById[deck];
  const Icon = icon ?? deckIcons[deck];
  return (
    <p className="deck-label">
      <span className="deck-label__dot" style={{ background: bandColor(deck) }} aria-hidden="true">
        <Icon strokeWidth={1.75} />
      </span>
      <span className="t-body1-strong" style={{ color: bandColor(deck) }}>
        {text ?? d.name}
      </span>
    </p>
  );
}

/** Prompt size scales with card width and prompt length; never below Fluent Subtitle 1. */
export function promptSize(width: number, length: number) {
  const divisor = length > 110 ? 21 : length > 70 ? 19 : 17;
  return Math.round(Math.max(20, Math.min(34, width / divisor)));
}
