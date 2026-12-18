import { cardById, deckById, depthOptions, mindById, mindReading, pairInvitations, stageById } from "../domain/content.ts";
import {
  MAX_PEOPLE,
  allDeckStatus,
  cleanName,
  curiosityTrio,
  drawFrom,
  nextSeat,
  pairKey,
  pickPair,
  pickUnused,
  type Pool,
  type Rng,
} from "../domain/rules.ts";
import type {
  CenterView,
  CommandResult,
  MemberView,
  RoomSnapshot,
  RoundView,
  TableCommand,
  TableTransport,
} from "../domain/snapshot.ts";
import type { Level, Mode, Playfulness, SessionLength, StageId } from "../domain/types.ts";

// Screen-share table: one controller, in memory, nothing persisted. It is not
// multiplayer and never pretends to show private votes or remote people: the
// names here are typed by whoever shares their screen.

interface Person {
  id: string;
  name: string;
  seat: number;
  tone: number;
}

interface LocalState {
  version: number;
  seq: number;
  mode: Mode;
  stage: StageId;
  sessionLength: SessionLength;
  playfulness: Playfulness;
  depth: Level;
  people: Person[];
  used: string[];
  usedMind: string[];
  usedPairs: string[];
  pairHistory: string[];
  center: CenterView;
  pool: Pool | null;
  round: RoundView | null;
  notice: { id: string; text: string } | null;
}

export interface LocalSetup {
  mode: Mode;
  sessionLength: SessionLength;
  playfulness: Playfulness;
  depth: Level;
}

const depthLabel = (d: Level) => depthOptions.find((o) => o.value === d)?.label ?? "";

export class LocalTable implements TableTransport {
  readonly kind = "local" as const;
  private state: LocalState;
  private snapshot: RoomSnapshot;
  private listeners = new Set<() => void>();
  private ids = 0;
  private readonly rng: Rng;

  constructor(setup: Partial<LocalSetup> = {}, rng: Rng = Math.random) {
    this.rng = rng;
    this.state = {
      version: 1,
      seq: 0,
      mode: setup.mode ?? "free-play",
      stage: "arrival",
      sessionLength: setup.sessionLength ?? 30,
      playfulness: setup.playfulness ?? "mixed",
      depth: setup.depth ?? 2,
      people: [],
      used: [],
      usedMind: [],
      usedPairs: [],
      pairHistory: [],
      center: { kind: "idle" },
      pool: null,
      round: null,
      notice: null,
    };
    this.snapshot = this.project();
  }

  getSnapshot(): RoomSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async dispatch(command: TableCommand): Promise<CommandResult> {
    return this.apply(command);
  }

  /** Synchronous core, also used directly by tests. */
  apply(command: TableCommand): CommandResult {
    const draft = structuredClone(this.state);
    const result = this.reduce(draft, command);
    if (result.ok) {
      draft.version += 1;
      this.state = draft;
      this.snapshot = this.project();
      for (const l of this.listeners) l();
    }
    return result;
  }

  async leave(): Promise<void> {
    // Closing the screen-share table forgets everything: names, cards, history.
    this.state = new LocalTable({}, this.rng).state;
    this.state.version = this.snapshot.version + 1;
    this.snapshot = this.project();
    for (const l of this.listeners) l();
  }

  private nextId(prefix: string) {
    this.ids += 1;
    return `${prefix}${this.ids}`;
  }

  private notice(s: LocalState, text: string) {
    s.notice = { id: this.nextId("n"), text };
  }

  private place(s: LocalState, center: CenterView, round: RoundView | null = null, pool: Pool | null = null) {
    s.center = center;
    s.round = round;
    s.pool = pool;
    s.seq += 1;
  }

  private draw(s: LocalState, pool: Pool, note: string | null = null): CommandResult {
    const card = drawFrom(pool, { depthCap: s.depth, playfulness: s.playfulness }, new Set(s.used), this.rng);
    if (!card) return { ok: false, code: "deck_empty" };
    s.used.push(card.id);
    this.place(s, { kind: "card", cardId: card.id, note, others: [], choices: null }, null, pool);
    return { ok: true };
  }

  private reduce(s: LocalState, c: TableCommand): CommandResult {
    switch (c.type) {
      case "add-person": {
        const clean = cleanName(c.name);
        if (!clean.ok) return { ok: false, code: clean.reason === "long" ? "name_long" : "name_invalid" };
        if (s.people.length >= MAX_PEOPLE) return { ok: false, code: "room_full" };
        if (s.people.some((p) => p.name.toLowerCase() === clean.name.toLowerCase())) return { ok: false, code: "name_taken" };
        const seat = nextSeat(s.people.map((p) => p.seat)) ?? 0;
        const tones = s.people.map((p) => p.tone);
        const tone = Array.from({ length: 12 }, (_, i) => i).find((i) => !tones.includes(i)) ?? 0;
        s.people.push({ id: this.nextId("p"), name: clean.name, seat, tone });
        // A newcomer was not part of an earlier yes to sensitive cards.
        if (s.depth === 3) {
          s.depth = 2;
          this.notice(s, `Depth is back to “${depthLabel(2)}” until everyone agrees again.`);
        }
        return { ok: true };
      }
      case "remove-person": {
        const before = s.people.length;
        s.people = s.people.filter((p) => p.id !== c.memberId);
        if (s.people.length === before) return { ok: false, code: "not_found" };
        const r = s.round;
        if (r?.kind === "pair" && r.pair?.includes(c.memberId)) this.place(s, { kind: "idle" });
        return { ok: true };
      }
      case "set-mode":
        s.mode = c.mode;
        if (s.center.kind === "closing") this.place(s, { kind: "idle" });
        return { ok: true };
      case "set-stage":
        s.stage = c.stage;
        if (c.stage === "closing") this.place(s, { kind: "closing" });
        else if (s.center.kind === "closing") this.place(s, { kind: "idle" });
        return { ok: true };
      case "set-length":
        s.sessionLength = c.length;
        return { ok: true };
      case "set-playfulness":
        s.playfulness = c.playfulness;
        return { ok: true };
      case "lower-depth": {
        if (c.to >= s.depth) return { ok: false, code: "not_lower" };
        s.depth = c.to;
        // Lowering depth is a boundary: anything deeper leaves the table.
        const tooDeep =
          (s.center.kind === "card" && cardById[s.center.cardId].depth > c.to) ||
          (s.round?.kind === "mind" && mindById[s.round.itemId].depth > c.to);
        if (tooDeep) {
          this.place(s, { kind: "idle" });
          this.notice(s, "Let's try something else.");
        }
        return { ok: true };
      }
      case "raise-depth":
        if (c.to <= s.depth) return { ok: false, code: "not_higher" };
        s.depth = c.to;
        return { ok: true };
      case "draw":
        return this.draw(s, { decks: [c.deck] });
      case "wildcard":
        return this.draw(s, { decks: ["wildcards"] });
      case "draw-stage": {
        const stage = stageById[s.stage];
        if (!stage.decks.length) {
          this.place(s, { kind: "closing" });
          return { ok: true };
        }
        return this.draw(s, { decks: stage.decks, maxDepth: stage.maxDepth });
      }
      case "skip": {
        if (s.center.kind !== "card" || !s.pool) return { ok: false, code: "no_card" };
        const pool = s.pool;
        const result = this.draw(s, pool, "Let's try something else.");
        if (!result.ok) {
          this.place(s, { kind: "idle" });
          this.notice(s, "Let's try something else. Choose any deck.");
        }
        return { ok: true };
      }
      case "clear":
        this.place(s, { kind: "idle" });
        return { ok: true };
      case "reshuffle":
        s.used = s.used.filter((id) => cardById[id].deck !== c.deck);
        return { ok: true };
      case "open-card": {
        if (s.center.kind !== "card" || !s.center.others.includes(c.cardId) || s.used.includes(c.cardId)) {
          return { ok: false, code: "not_available" };
        }
        const others = s.center.others.filter((id) => id !== c.cardId);
        s.used.push(c.cardId);
        this.place(s, { kind: "card", cardId: c.cardId, note: null, others, choices: null }, null, { decks: [cardById[c.cardId].deck] });
        return { ok: true };
      }
      case "start-round":
        return this.startRound(s, c.kind);
      case "close-round": {
        const r = s.round;
        if (!r || r.id !== c.roundId || r.kind !== "mind") return { ok: false, code: "stale_round" };
        if (r.status === "input") r.status = "count";
        else if (r.status === "count") r.status = "revealed";
        else return { ok: false, code: "stale_round" };
        return { ok: true };
      }
      case "pick-option": {
        const r = s.round;
        if (!r || r.id !== c.roundId || r.kind !== "curiosity") return { ok: false, code: "stale_round" };
        const chosen = r.options[c.index];
        if (!chosen) return { ok: false, code: "invalid" };
        s.used.push(chosen.cardId);
        const others = r.options.filter((_, i) => i !== c.index).map((o) => o.cardId);
        this.place(s, { kind: "card", cardId: chosen.cardId, note: null, others, choices: null }, null, {
          decks: [cardById[chosen.cardId].deck],
        });
        return { ok: true };
      }
      case "cancel-round":
        if (!s.round || s.round.id !== c.roundId) return { ok: false, code: "stale_round" };
        this.place(s, { kind: "idle" });
        return { ok: true };
      case "pair-redraw":
        return this.startRound(s, "pair");
      case "pair-lighter": {
        if (s.round?.kind !== "pair") return { ok: false, code: "no_pair" };
        s.round.lighter = !s.round.lighter;
        return { ok: true };
      }
      case "wrap-up":
        if (s.mode === "journey") s.stage = "closing";
        this.place(s, { kind: "closing" });
        return { ok: true };
      default:
        // Private answers, votes, invites and logistics only exist online.
        return { ok: false, code: "not_available" };
    }
  }

  private startRound(s: LocalState, kind: "mind" | "curiosity" | "pair"): CommandResult {
    const id = this.nextId("r");
    if (kind === "mind") {
      const item = pickUnused(
        mindReading.filter((m) => m.depth <= s.depth),
        s.usedMind,
        this.rng,
      );
      s.usedMind = s.usedMind.length >= mindReading.length - 1 ? [item.id] : [...s.usedMind, item.id];
      this.place(s, { kind: "round" }, {
        id,
        kind: "mind",
        status: "input",
        itemId: item.id,
        rosterCount: s.people.length,
        doneCount: 0,
        inRoster: true,
        mine: null,
        result: null,
      });
      return { ok: true };
    }
    if (kind === "curiosity") {
      const trio = curiosityTrio({ depthCap: s.depth, playfulness: s.playfulness }, new Set(s.used), this.rng);
      if (trio.length < 2) return { ok: false, code: "deck_empty" };
      this.place(s, { kind: "round" }, {
        id,
        kind: "curiosity",
        status: "input",
        options: trio.map((card) => ({ cardId: card.id, votes: [] })),
        inRoster: true,
        myChoice: null,
      });
      return { ok: true };
    }
    const pair = pickPair(
      s.people.map((p) => p.id),
      s.pairHistory,
      this.rng,
    );
    if (!pair) return { ok: false, code: "need_two" };
    const invite = pickUnused(pairInvitations, s.usedPairs, this.rng);
    s.usedPairs = s.usedPairs.length >= pairInvitations.length ? [invite.id] : [...s.usedPairs, invite.id];
    s.pairHistory.push(pairKey(pair[0], pair[1]));
    this.place(s, { kind: "round" }, {
      id,
      kind: "pair",
      status: "revealed",
      inviteId: invite.id,
      rosterCount: s.people.length,
      doneCount: s.people.length,
      inRoster: true,
      mine: null,
      pair,
      lighter: false,
    });
    return { ok: true };
  }

  private project(): RoomSnapshot {
    const s = this.state;
    const members: MemberView[] = s.people.map((p) => ({
      id: p.id,
      name: p.name,
      tone: p.tone,
      seat: p.seat,
      isHost: false,
      isMe: false,
    }));
    return {
      transport: "local",
      roomId: "local",
      version: s.version,
      seq: s.seq,
      mode: s.mode,
      stage: s.stage,
      sessionLength: s.sessionLength,
      playfulness: s.playfulness,
      depthCap: s.depth,
      locked: false,
      expiresAt: null,
      channel: null,
      members,
      me: null,
      center: s.center,
      round: s.round,
      vote: null,
      decks: allDeckStatus({ depthCap: s.depth, playfulness: s.playfulness }, new Set(s.used)),
      notice: s.notice,
      // One shared screen: whoever has the mouse deals.
      turns: false,
      turnMember: null,
    };
  }
}

/** Deck name for messages, kept here so the UI and tests share it. */
export const deckName = (id: keyof typeof deckById) => deckById[id].name;
