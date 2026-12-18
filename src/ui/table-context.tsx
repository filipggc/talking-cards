import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import type { CommandResult, MemberView, RoomSnapshot, TableCommand, TableTransport } from "../domain/snapshot.ts";
import type { OnlineStatus, OnlineTable } from "../transport/online.ts";
import { toServerCommand } from "../transport/commands.ts";
import { messageFor } from "../app/messages.ts";
import { toast } from "../app/stores.ts";
import { aimNextCard } from "./geometry.ts";
import type { Presence } from "./kit.tsx";

export interface TableApi {
  table: TableTransport;
  snap: RoomSnapshot;
  isOnline: boolean;
  online: OnlineStatus | null;
  /** False while the table service cannot confirm anything (offline / reconnecting). */
  canAct: boolean;
  /** Online tables deal cards only once two people are seated. */
  needTwo: boolean;
  /** A mechanic round is collecting input or opt-ins. */
  roundOpen: boolean;
  /** Online "take turns": the person who deals next (null when turns are off or free to take). */
  turnHolder: MemberView | null;
  /** You may deal a card or start a round now (always true when turns are off). */
  myTurn: boolean;
  /** You dealt the card in the centre, so you may start its follow-up round. */
  ownsCard: boolean;
  presenceOf: (m: MemberView) => Presence | undefined;
  /** Objects that were already on the table when this view opened don't replay their entrance. */
  animates: (seq: number) => boolean;
  /**
   * Dispatch a command; `from` is the control it started at (card fly-in origin).
   * Failures are toasted unless `quiet` (the caller shows them inline).
   */
  run: (command: TableCommand, from?: Element | null, options?: { quiet?: boolean }) => Promise<CommandResult>;
}

const Ctx = createContext<TableApi | null>(null);

export function useTableApi(): TableApi {
  const api = useContext(Ctx);
  if (!api) throw new Error("useTableApi outside TableProvider");
  return api;
}

export const isOnlineTable = (t: TableTransport): t is OnlineTable => t.kind === "online";

// Shown by the ended screen or the offline banner instead of a toast.
const QUIET = new Set(["not_member", "not_authenticated"]);

export function TableProvider({ table, children }: { table: TableTransport; children: ReactNode }) {
  const subscribe = useCallback((l: () => void) => table.subscribe(l), [table]);
  const snap = useSyncExternalStore(subscribe, () => table.getSnapshot());
  const online = useSyncExternalStore(subscribe, () => (isOnlineTable(table) ? table.getStatus() : null));
  const inFlight = useRef(false);
  const firstSeq = useRef(snap.seq);
  const animates = useCallback((seq: number) => seq > firstSeq.current, []);

  const isOnline = table.kind === "online";
  const canAct = !online || (online.closed === null && (online.connection === "live" || online.connection === "connecting"));
  const roundOpen = Boolean(snap.round && (snap.round.status === "input" || snap.round.status === "opt_in"));
  const myId = snap.me?.memberId ?? null;
  const turnHolder = (snap.turns && snap.members.find((m) => m.id === snap.turnMember)) || null;
  const myTurn = !turnHolder || turnHolder.id === myId;
  const ownsCard = snap.center.kind === "card" && Boolean(myId) && snap.center.drawnBy === myId;

  // Say so once when the turn reaches you (not when you open the table holding it).
  const lastTurn = useRef(snap.turnMember);
  useEffect(() => {
    const was = lastTurn.current;
    lastTurn.current = snap.turnMember;
    if (snap.turns && myId && snap.turnMember === myId && was !== myId && snap.members.length > 1) {
      toast("Your turn to deal the next card, whenever the group is ready.", "info");
    }
  }, [snap.turns, snap.turnMember, myId, snap.members.length]);

  const run = useCallback(
    async (command: TableCommand, from?: Element | null, options?: { quiet?: boolean }): Promise<CommandResult> => {
      if (!canAct) {
        toast(messageFor(online?.connection === "offline" ? "offline" : "network"), "error");
        return { ok: false, code: "offline" };
      }
      // Centre-changing commands are based on the version we can see; one at a time.
      const versioned = isOnline && Boolean(toServerCommand(command)?.versioned);
      if (versioned && inFlight.current) return { ok: false, code: "busy" };
      if (from !== undefined) aimNextCard(from);
      if (versioned) inFlight.current = true;
      try {
        const res = await table.dispatch(command);
        if (!res.ok && !QUIET.has(res.code) && !options?.quiet) {
          toast(messageFor(res.code), res.code === "conflict" ? "info" : "error");
        }
        return res;
      } finally {
        if (versioned) inFlight.current = false;
      }
    },
    [table, canAct, isOnline, online?.connection],
  );

  const presenceOf = useCallback(
    (m: MemberView): Presence | undefined => {
      if (!online) return undefined;
      if (m.isMe) return online.connection === "live" ? "online" : online.connection === "connecting" ? undefined : "reconnecting";
      return online.online.has(m.id) ? "online" : "away";
    },
    [online],
  );

  const api = useMemo<TableApi>(
    () => ({
      table,
      snap,
      isOnline,
      online,
      canAct,
      needTwo: isOnline && snap.members.length < 2,
      roundOpen,
      turnHolder,
      myTurn,
      ownsCard,
      presenceOf,
      animates,
      run,
    }),
    [table, snap, isOnline, online, canAct, roundOpen, turnHolder, myTurn, ownsCard, presenceOf, animates, run],
  );
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
