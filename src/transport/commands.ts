import type { TableCommand } from "../domain/snapshot.ts";

// Maps UI commands to the server's tc_command vocabulary
// (supabase/migrations/…_tc_game.sql). tests/unit/sql.test.ts checks that
// every name exists there and that VERSIONED matches the server's list.

export interface ServerCommand {
  name: string;
  args: Record<string, unknown>;
  /** Must carry the room version it was based on (centre-changing commands). */
  versioned: boolean;
}

export const VERSIONED = new Set([
  "draw",
  "skip",
  "clear",
  "open_card",
  "set_stage",
  "wrap_up",
  "start_round",
  "close_round",
  "cancel_round",
  "pair_redraw",
]);

const cmd = (name: string, args: Record<string, unknown> = {}): ServerCommand => ({
  name,
  args,
  versioned: VERSIONED.has(name),
});

/** null = only meaningful in screen-share mode. */
export function toServerCommand(c: TableCommand): ServerCommand | null {
  switch (c.type) {
    case "draw":
      return cmd("draw", { deck: c.deck });
    case "draw-stage":
      return cmd("draw", { stage: true });
    case "wildcard":
      return cmd("draw", { deck: "wildcards" });
    case "skip":
      return cmd("skip");
    case "clear":
      return cmd("clear");
    case "reshuffle":
      return cmd("reshuffle", { deck: c.deck });
    case "open-card":
      return cmd("open_card", { cardId: c.cardId });
    case "set-mode":
      return cmd("set_mode", { mode: c.mode });
    case "set-stage":
      return cmd("set_stage", { stage: c.stage });
    case "set-length":
      return cmd("set_length", { length: c.length });
    case "set-playfulness":
      return cmd("set_playfulness", { playfulness: c.playfulness });
    case "lower-depth":
      return cmd("lower_depth", { to: c.to });
    case "raise-depth":
      return cmd("start_vote", { kind: "depth", target: c.to });
    case "start-round":
      return cmd("start_round", { kind: c.kind });
    case "answer":
      return cmd("respond", { roundId: c.roundId, choice: c.choice, share: c.share });
    case "vote-option":
      return cmd("respond", { roundId: c.roundId, index: c.index });
    case "willing":
      return cmd("respond", { roundId: c.roundId, willing: c.willing });
    case "close-round":
      return cmd("close_round", { roundId: c.roundId });
    case "cancel-round":
      return cmd("cancel_round", { roundId: c.roundId });
    case "pair-redraw":
      return cmd("pair_redraw");
    case "pair-pass":
      return cmd("pair_pass");
    case "pair-lighter":
      return cmd("pair_lighter");
    case "respond-vote":
      return cmd("respond_vote", { voteId: c.voteId, agree: c.agree });
    case "cancel-vote":
      return cmd("cancel_vote", { voteId: c.voteId });
    case "propose-end":
      return cmd("start_vote", { kind: "end" });
    case "wrap-up":
      return cmd("wrap_up");
    case "rotate-invite":
      return cmd("rotate_invite");
    case "set-lock":
      return cmd("set_lock", { locked: c.locked });
    case "remove-member":
      return cmd("remove_member", { memberId: c.memberId });
    case "transfer-host":
      return cmd("transfer_host", { memberId: c.memberId });
    case "pass-turn":
      return cmd("pass_turn", { from: c.from });
    case "set-turns":
      return cmd("set_turns", { on: c.on });
    case "pick-option":
    case "add-person":
    case "remove-person":
      return null;
  }
}

/** Every server command name the client can send (leave is sent by OnlineTable.leave()). */
export const SERVER_COMMANDS = [
  "draw",
  "skip",
  "clear",
  "reshuffle",
  "open_card",
  "set_mode",
  "set_stage",
  "set_length",
  "set_playfulness",
  "lower_depth",
  "start_vote",
  "respond_vote",
  "cancel_vote",
  "start_round",
  "respond",
  "close_round",
  "cancel_round",
  "pair_redraw",
  "pair_pass",
  "pair_lighter",
  "wrap_up",
  "rotate_invite",
  "set_lock",
  "remove_member",
  "transfer_host",
  "pass_turn",
  "set_turns",
  "leave",
] as const;
