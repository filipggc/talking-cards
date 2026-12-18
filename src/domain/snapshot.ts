import type { DeckId, Level, Mode, Playfulness, SessionLength, StageId } from "./types.ts";

// The one shape the UI renders, whichever transport produced it. Online, the
// server builds it per viewer (supabase/migrations …_game.sql, tc_private.snapshot):
// private answers and consent never appear in it, only counts and your own input.

export interface MemberView {
  id: string;
  name: string;
  /** Avatar colour slot 0–11. */
  tone: number;
  /** Stable seat slot 0–11. */
  seat: number;
  /** Handles logistics (invite, lock). Not a moderator. */
  isHost: boolean;
  isMe: boolean;
}

export type CenterView =
  | { kind: "idle" }
  | {
      kind: "card";
      cardId: string;
      /** Neutral note shown above the card, e.g. after a skip. */
      note: string | null;
      /** Curiosity alternatives that are still available to open instead. */
      others: string[];
      /** Online Curiosity: how many people chose each face-down card (public by design). */
      choices: { cardIds: string[]; counts: number[] } | null;
      /** Online: who dealt this card (they may start its follow-up round). */
      drawnBy?: string | null;
    }
  | { kind: "round" }
  | { kind: "closing" };

export interface MindRound {
  id: string;
  kind: "mind";
  /** "count" is the screen-share 3-2-1; online rounds go straight to "revealed". */
  status: "input" | "count" | "revealed";
  itemId: string;
  rosterCount: number;
  doneCount: number;
  inRoster: boolean;
  mine: { status: "pending" | "answered" | "passed"; choice: string | null; share: boolean } | null;
  /** Unnamed aggregate of the answers people chose to include. */
  result: { counts: Record<string, number>; shared: number } | null;
}

export interface CuriosityRound {
  id: string;
  kind: "curiosity";
  status: "input";
  /** Live choices are public by design; the cards are never sensitive. */
  options: { cardId: string; votes: string[] }[];
  inRoster: boolean;
  myChoice: number | null;
}

export interface PairRound {
  id: string;
  kind: "pair";
  status: "opt_in" | "revealed";
  /** Chosen when the pair is drawn; null while people decide. */
  inviteId: string | null;
  rosterCount: number;
  /** Answers so far, yes or no alike: never how many said yes. */
  doneCount: number;
  inRoster: boolean;
  mine: "pending" | "willing" | "not-now" | null;
  pair: [string, string] | null;
  lighter: boolean;
}

export type RoundView = MindRound | CuriosityRound | PairRound;

/** A private group check: only counts and the outcome are shared. */
export interface VoteView {
  id: string;
  kind: "depth" | "end";
  target: Level | null;
  rosterCount: number;
  doneCount: number;
  inRoster: boolean;
  mine: "pending" | "answered" | null;
}

export interface RoomSnapshot {
  transport: "local" | "online";
  roomId: string;
  /** Monotonic; every committed change increments it. */
  version: number;
  /** Increments whenever a new object lands in the centre (animation key). */
  seq: number;
  mode: Mode;
  stage: StageId;
  sessionLength: SessionLength;
  playfulness: Playfulness;
  depthCap: Level;
  locked: boolean;
  expiresAt: string | null;
  /** Private Realtime topic for this room (online only). */
  channel: string | null;
  members: MemberView[];
  me: { memberId: string; isHost: boolean } | null;
  center: CenterView;
  round: RoundView | null;
  vote: VoteView | null;
  decks: Record<DeckId, { total: number; left: number }>;
  /** Latest outcome to announce once (vote results and similar). */
  notice: { id: string; text: string } | null;
  /** Online "take turns": only turnMember deals the next card. Screen-share: always false. */
  turns: boolean;
  /** Whose turn it is to deal; null when turns are off or the turn is free to take. */
  turnMember: string | null;
}

export type TableCommand =
  | { type: "draw"; deck: DeckId }
  | { type: "draw-stage" }
  | { type: "wildcard" }
  | { type: "skip" }
  | { type: "clear" }
  | { type: "reshuffle"; deck: DeckId }
  | { type: "open-card"; cardId: string }
  | { type: "set-mode"; mode: Mode }
  | { type: "set-stage"; stage: StageId }
  | { type: "set-length"; length: SessionLength }
  | { type: "set-playfulness"; playfulness: Playfulness }
  | { type: "lower-depth"; to: Level }
  /** Screen-share: after a spoken yes from everyone. Online: starts a private vote. */
  | { type: "raise-depth"; to: Level }
  | { type: "start-round"; kind: "mind" | "curiosity" | "pair" }
  | { type: "answer"; roundId: string; choice: string | null; share: boolean }
  | { type: "vote-option"; roundId: string; index: number | null }
  | { type: "willing"; roundId: string; willing: boolean }
  /** Screen-share curiosity: the controller turns over the card the group picked. */
  | { type: "pick-option"; roundId: string; index: number }
  /** Reveal (mind), open the most-chosen card (curiosity) or draw the pair. */
  | { type: "close-round"; roundId: string }
  | { type: "cancel-round"; roundId: string }
  | { type: "pair-redraw" }
  | { type: "pair-pass" }
  | { type: "pair-lighter" }
  | { type: "respond-vote"; voteId: string; agree: boolean }
  | { type: "cancel-vote"; voteId: string }
  | { type: "propose-end" }
  | { type: "wrap-up" }
  | { type: "add-person"; name: string }
  | { type: "remove-person"; memberId: string }
  | { type: "rotate-invite" }
  | { type: "set-lock"; locked: boolean }
  | { type: "remove-member"; memberId: string }
  | { type: "transfer-host"; memberId: string }
  /** Hand the turn on. `from` is the turn being passed, so two clicks move it once. */
  | { type: "pass-turn"; from: string | null }
  | { type: "set-turns"; on: boolean };

export type CommandResult = { ok: true; data?: Record<string, unknown> } | { ok: false; code: string };

/**
 * One table, one transport. Screen-share mode uses LocalTable (in memory, one
 * controller); online rooms use OnlineTable (Supabase). Creating and joining
 * live in each transport module because their inputs differ.
 */
export interface TableTransport {
  readonly kind: "local" | "online";
  getSnapshot(): RoomSnapshot;
  subscribe(listener: () => void): () => void;
  dispatch(command: TableCommand): Promise<CommandResult>;
  leave(): Promise<void>;
}
