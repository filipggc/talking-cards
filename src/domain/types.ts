// Content, intensity, experience, mechanics and presence are separate concerns
// (product spec §3). These types are shared by both transports and the UI.

export type DeckId =
  | "lets-laugh"
  | "behind-the-mask"
  | "the-unspoken"
  | "through-your-eyes"
  | "lets-disagree"
  | "what-if"
  | "down-the-rabbit-hole"
  | "wildcards";

export type Level = 1 | 2 | 3;
export type CardFormat = "open" | "round" | "pair" | "self-first";
export type MechanicId = "classic-draw" | "mind-reading" | "follow-your-curiosity" | "unexpected-connection";
export type CardAction = "choose-deck" | "pair";
export type Mode = "free-play" | "journey";
export type StageId = "arrival" | "opening" | "exploring" | "encountering" | "closing";
export type SessionLength = 15 | 30 | 60;
export type Playfulness = "gentle" | "mixed" | "experimental";

export interface Card {
  id: string;
  schemaVersion: 1;
  deck: DeckId;
  /** Wildcards carry a short name ("Plot Twist"). */
  title?: string;
  text: string;
  teaser: string;
  /** 1 light / 2 personally reflective / 3 potentially sensitive. */
  depth: Level;
  /** 1 familiar / 2 playful / 3 challenges habitual scripts. */
  disruption: Level;
  mechanics: MechanicId[];
  format: CardFormat;
  minPlayers: number;
  maxPlayers: number;
  tags: string[];
  source: "curated";
  action?: CardAction;
}

export interface Deck {
  id: DeckId;
  name: string;
  purpose: string;
  /** Fill for the deck back; ivory text on it clears 4.5:1. */
  color: string;
  /** Pattern stroke colour on the deck back. */
  tint: string;
}

export interface MindReadingItem {
  id: string;
  schemaVersion: 1;
  deck: DeckId;
  prompt: string;
  options: { id: string; label: string }[];
  followUp: string;
  depth: Level;
  disruption: Level;
  /** Online: unnamed aggregate of the answers people chose to include. */
  reveal: "aggregate";
}

export interface PairInvitation {
  id: string;
  schemaVersion: 1;
  deck: DeckId;
  text: string;
  /** Low-pressure variant. */
  lighter: string;
}

export interface Stage {
  id: StageId;
  name: string;
  intent: string;
  decks: DeckId[];
  /** Arrival stays low-stakes whatever the table allows. */
  maxDepth?: Level;
  mechanic?: Exclude<MechanicId, "classic-draw">;
  invitations: Record<SessionLength, number>;
}
