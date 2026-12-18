import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DoorOpen, Info, Link2, Settings2, Sunset, Volume2, VolumeX, WifiOff, XCircle } from "lucide-react";
import { cardById, deckById, mindById, pairById } from "../domain/content.ts";
import type { RoomSnapshot, TableTransport } from "../domain/snapshot.ts";
import type { Mode } from "../domain/types.ts";
import { LocalTable } from "../transport/local.ts";
import { hasSavedRoom, parseInvite } from "../transport/storage.ts";
import type { ClosedReason } from "../transport/online.ts";
import { playCue, unlockAudio, type Cue } from "../audio/sound.ts";
import { onlineAvailable } from "./config.ts";
import { messageFor } from "./messages.ts";
import { loadOnline } from "./online-loader.ts";
import { announce, prefs, toast, useAnnouncement, usePrefs, useToasts } from "./stores.ts";
import { Button, Dialog, MessageBar, cx } from "../ui/kit.tsx";
import { TableProvider, isOnlineTable, useTableApi } from "../ui/table-context.tsx";
import { TableSurface } from "../ui/table-surface.tsx";
import { CenterStage } from "../ui/center.tsx";
import { ControlStrip, JourneyBar, VoteBar } from "../ui/controls.tsx";
import { SettingsDrawer } from "../ui/settings.tsx";
import { InviteBox, LockSwitch } from "../ui/invite.tsx";
import { ShellContext, type ShellActions } from "../ui/shell-context.ts";
import { Busy, Ended, LocalSetup, OnlineForm, Welcome, type Notice } from "../ui/screens.tsx";

// A stable key per table instance, so a new table never inherits the last one's view state.
const tableKeys = new WeakMap<TableTransport, number>();
let lastKey = 0;
function keyOf(t: TableTransport): number {
  let k = tableKeys.get(t);
  if (k === undefined) {
    k = ++lastKey;
    tableKeys.set(t, k);
  }
  return k;
}

type Screen =
  | { kind: "boot" }
  | { kind: "welcome"; notice?: Notice }
  | { kind: "local-setup"; table: LocalTable }
  | { kind: "create" }
  | { kind: "join"; token: string; notice?: Notice }
  | { kind: "busy"; text: string }
  | { kind: "table"; table: TableTransport }
  | { kind: "ended"; reason: ClosedReason; unconfirmed?: boolean };

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: "boot" });
  const { reduceMotion } = usePrefs();

  useEffect(() => {
    document.documentElement.dataset.reduceMotion = String(reduceMotion);
  }, [reduceMotion]);

  const enter = useCallback((table: TableTransport) => {
    if (isOnlineTable(table)) table.start();
    prefs.set((p) => ({ ...p, focus: false }));
    setScreen({ kind: "table", table });
  }, []);

  const resume = useCallback(async () => {
    if (!loadOnline) return setScreen({ kind: "welcome" });
    setScreen({ kind: "busy", text: "Reconnecting to the table…" });
    try {
      const res = await (await loadOnline()).resumeTable();
      if (res.ok) return enter(res.table);
      if (res.code === "none") return setScreen({ kind: "welcome" });
      if (res.code === "not_member") return setScreen({ kind: "welcome", notice: { intent: "info", text: "That table has closed." } });
      setScreen({ kind: "welcome", notice: { intent: "warning", text: "Couldn't reach your table just now.", retry: true } });
    } catch {
      setScreen({ kind: "welcome", notice: { intent: "warning", text: "Couldn't reach your table just now.", retry: true } });
    }
  }, [enter]);

  const openInvite = useCallback(
    async (token: string) => {
      if (!loadOnline || !onlineAvailable) {
        return setScreen({
          kind: "welcome",
          notice: { intent: "warning", text: "This invite is for an online table, but online tables aren't set up on this copy of Talking Cards." },
        });
      }
      setScreen({ kind: "busy", text: "Checking your invite…" });
      try {
        const res = await (await loadOnline()).probeInvite(token);
        if (res.ok) return enter(res.table);
        if (res.code === "needs_name") return setScreen({ kind: "join", token });
        if (["invite_invalid", "room_locked", "removed", "room_full"].includes(res.code)) {
          return setScreen({ kind: "welcome", notice: { intent: "error", text: messageFor(res.code) } });
        }
        setScreen({ kind: "join", token, notice: { intent: "warning", text: messageFor(res.code) } });
      } catch {
        setScreen({ kind: "join", token, notice: { intent: "warning", text: messageFor("network") } });
      }
    },
    [enter],
  );

  // Boot: an invite in the address bar wins; otherwise return to a table this browser is seated at.
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const hash = location.hash;
    if (hash.startsWith("#join=")) {
      // The token leaves the address bar (and history) straight away.
      history.replaceState(null, "", location.pathname + location.search);
      const token = parseInvite(hash);
      if (!token) return setScreen({ kind: "welcome", notice: { intent: "error", text: messageFor("invite_invalid") } });
      void openInvite(token);
      return;
    }
    if (onlineAvailable && hasSavedRoom()) {
      void resume();
      return;
    }
    setScreen({ kind: "welcome" });
  }, [openInvite, resume]);

  // An invite pasted into the address bar of an open tab only changes the hash.
  const atTable = screen.kind === "table" && screen.table.kind === "online";
  useEffect(() => {
    const onHash = () => {
      const hash = location.hash;
      if (!hash.startsWith("#join=")) return;
      history.replaceState(null, "", location.pathname + location.search);
      const token = parseInvite(hash);
      if (atTable) toast("You're already at an online table. Leave it first to join another.");
      else if (token) void openInvite(token);
      else setScreen({ kind: "welcome", notice: { intent: "error", text: messageFor("invite_invalid") } });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [atTable, openInvite]);

  const home = useCallback((notice?: Notice) => setScreen({ kind: "welcome", notice }), []);
  const startLocal = useCallback(() => setScreen({ kind: "local-setup", table: new LocalTable() }), []);

  let body;
  switch (screen.kind) {
    case "boot":
      body = null;
      break;
    case "welcome":
      body = (
        <Welcome
          notice={screen.notice}
          canReturn={onlineAvailable && hasSavedRoom()}
          onCreate={() => setScreen({ kind: "create" })}
          onLocal={startLocal}
          onJoin={(token) => void openInvite(token)}
          onRetry={() => void resume()}
          onReturn={() => void resume()}
        />
      );
      break;
    case "busy":
      body = <Busy text={screen.text} />;
      break;
    case "create":
      body = <OnlineForm kind="create" onOpened={enter} onBack={() => home()} />;
      break;
    case "join":
      body = <OnlineForm kind="join" token={screen.token} notice={screen.notice} onOpened={enter} onBack={() => home()} />;
      break;
    case "local-setup":
      body = (
        <TableProvider table={screen.table}>
          <AppBar />
          <main>
            <LocalSetup onOpen={() => enter(screen.table)} onBack={() => home()} />
          </main>
        </TableProvider>
      );
      break;
    case "table":
      body = (
        <TableProvider key={keyOf(screen.table)} table={screen.table}>
          <TableScreen
            onEnded={(reason, unconfirmed) => setScreen({ kind: "ended", reason, unconfirmed })}
            onClosedLocal={() => home()}
            onScreenShare={() => {
              if (isOnlineTable(screen.table)) screen.table.stop();
              startLocal();
            }}
          />
        </TableProvider>
      );
      break;
    case "ended":
      body = (
        <Ended
          reason={screen.reason}
          unconfirmed={screen.unconfirmed}
          onCreate={() => setScreen({ kind: "create" })}
          onHome={() => home()}
        />
      );
      break;
  }

  const plain = screen.kind !== "table" && screen.kind !== "local-setup";
  return (
    <div className="app">
      <a href="#table-work" className="skip-link">
        Skip to the table
      </a>
      {plain && (
        <>
          <AppBar />
          <main>{body}</main>
        </>
      )}
      {!plain && body}
      <LiveRegion />
      <Toaster />
    </div>
  );
}

// ---------------------------------------------------------------- app bar

function LogoMark() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false" style={{ flex: "none" }}>
      <rect x="3" y="5" width="11" height="15" rx="2.5" transform="rotate(-12 8.5 12.5)" fill="var(--colorBrandBackground)" />
      <rect x="9.5" y="4" width="11" height="15" rx="2.5" transform="rotate(9 15 11.5)" fill="#e8a33d" />
      <circle cx="15" cy="11.5" r="2.2" fill="#fbf7ef" />
    </svg>
  );
}

function SoundToggle() {
  const { sound } = usePrefs();
  return (
    <Button
      appearance="subtle"
      iconOnly
      icon={sound ? <Volume2 /> : <VolumeX />}
      aria-label="Sound effects"
      aria-pressed={sound}
      title={sound ? "Sound on" : "Sound off"}
      onClick={() => {
        if (!sound) unlockAudio();
        prefs.set((p) => ({ ...p, sound: !p.sound }));
      }}
    />
  );
}

/** Fluent 2 app bar. On a table it also carries the shared mode switch and quiet global controls. */
function AppBar({ table }: { table?: { onLeave: () => void; onInvite: () => void } }) {
  return (
    <header className="appbar">
      <div className="appbar__brand">
        <LogoMark />
        <span className={cx("appbar__name", table && "appbar__name--hide-narrow")}>Talking Cards</span>
        {table ? <TableTag /> : null}
      </div>
      {table && <ModeTabs />}
      <div className="appbar__actions">
        {table && <ConnectionPill />}
        {table && <InviteButton onInvite={table.onInvite} />}
        <SoundToggle />
        {table && <TableActions onLeave={table.onLeave} />}
      </div>
    </header>
  );
}

function TableTag() {
  const { isOnline } = useTableApi();
  return <span className="appbar__tag">{isOnline ? "Online table" : "Screen-share table"}</span>;
}

function ModeTabs() {
  const { snap, run, canAct } = useTableApi();
  const modes: { id: Mode; label: string }[] = [
    { id: "free-play", label: "Free Play" },
    { id: "journey", label: "The Journey" },
  ];
  return (
    <div role="group" aria-label="How the session unfolds" className="appbar__tabs">
      {modes.map((m) => (
        <button
          key={m.id}
          type="button"
          className="tab"
          aria-pressed={snap.mode === m.id}
          disabled={!canAct}
          onClick={() => snap.mode !== m.id && void run({ type: "set-mode", mode: m.id })}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

function ConnectionPill() {
  const { online } = useTableApi();
  if (!online) return null;
  const c = online.connection;
  const text = c === "live" ? "Connected" : c === "connecting" ? "Connecting…" : c === "offline" ? "Offline" : "Reconnecting…";
  return (
    <span className="status-pill hide-narrow" role="status">
      <span className={`presence presence--${c === "live" ? "online" : "reconnecting"}`} style={{ position: "static" }} />
      {text}
    </span>
  );
}

function InviteButton({ onInvite }: { onInvite: () => void }) {
  const { isOnline } = useTableApi();
  if (!isOnline) return null;
  return (
    <Button appearance="subtle" icon={<Link2 />} onClick={onInvite}>
      <span className="hide-narrow">Invite</span>
      <span className="sr-only">Invite people</span>
    </Button>
  );
}

function TableActions({ onLeave }: { onLeave: () => void }) {
  const { run, canAct, isOnline } = useTableApi();
  return (
    <>
      <Button
        appearance="subtle"
        iconOnly
        icon={<Settings2 />}
        aria-label="Table settings"
        title="Table settings"
        onClick={() => prefs.set((p) => ({ ...p, settingsOpen: true }))}
      />
      <Button icon={<Sunset />} disabled={!canAct} onClick={() => void run({ type: "wrap-up" })}>
        <span className="hide-narrow">Wrap up</span>
        <span className="sr-only">Wrap up the session</span>
      </Button>
      {isOnline && (
        <Button appearance="subtle" iconOnly icon={<DoorOpen />} aria-label="Leave the table" title="Leave the table" onClick={onLeave} />
      )}
    </>
  );
}

// ---------------------------------------------------------------- the table

function TableScreen({
  onEnded,
  onClosedLocal,
  onScreenShare,
}: {
  onEnded: (reason: ClosedReason, unconfirmed?: boolean) => void;
  onClosedLocal: () => void;
  onScreenShare: () => void;
}) {
  const api = useTableApi();
  const { snap, table, online, isOnline, presenceOf, run, canAct } = api;
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const leaving = useRef(false);
  useTableEffects();

  useEffect(() => {
    if (online?.closed && !leaving.current) onEnded(online.closed);
  }, [online?.closed, onEnded]);

  const leave = async () => {
    if (!isOnlineTable(table)) return;
    leaving.current = true;
    setLeaveOpen(false);
    const res = await table.leaveTable();
    onEnded("left", !res.ok);
  };
  const proposeEnd = async () => {
    setLeaveOpen(false);
    const res = await run({ type: "propose-end" });
    if (res.ok && !res.data?.closed) toast("Everyone is being asked privately. The table closes only if all agree.");
  };
  const closeLocal = async () => {
    setCloseOpen(false);
    await table.leave();
    onClosedLocal();
  };

  const shell = useMemo<ShellActions>(
    () => ({
      requestLeave: () => setLeaveOpen(true),
      closeLocal: () => setCloseOpen(true),
      openInvite: () => setInviteOpen(true),
    }),
    [],
  );

  const round = snap.round;
  const pair = round?.kind === "pair" && round.status === "revealed" ? round.pair : null;
  const connection = online?.connection;

  return (
    <ShellContext.Provider value={shell}>
      <AppBar table={{ onLeave: shell.requestLeave, onInvite: shell.openInvite }} />
      <main className="table-screen">
        <h1 className="sr-only">{isOnline ? "Online table" : "Screen-share table"}</h1>
        {(connection === "reconnecting" || connection === "offline") && (
          <MessageBar
            intent="warning"
            action={
              <Button size="small" onClick={onScreenShare}>
                Use screen-share instead
              </Button>
            }
          >
            {connection === "offline"
              ? "You're offline. Your last confirmed view is still here; actions are paused until you're back."
              : "Reconnecting to the table. Your last confirmed view is still here."}
          </MessageBar>
        )}
        {snap.mode === "journey" && <JourneyBar />}
        <section id="table-work" tabIndex={-1} aria-label="The table" className="table-screen__stage" style={{ outline: "none" }}>
          <TableSurface
            members={snap.members}
            pair={pair}
            presenceOf={isOnline ? presenceOf : undefined}
            turn={snap.turns && snap.members.length > 1 ? snap.turnMember : null}
          >
            {(box) => <CenterStage {...box} />}
          </TableSurface>
        </section>
        {isOnline && <VoteBar />}
        <ControlStrip />
      </main>
      <SettingsDrawer />
      <Dialog
        open={inviteOpen}
        title="Invite people"
        onClose={() => setInviteOpen(false)}
        actions={<Button onClick={() => setInviteOpen(false)}>Done</Button>}
      >
        <InviteBox />
        <LockSwitch />
      </Dialog>
      <Dialog
        open={leaveOpen}
        title="Leave the table?"
        onClose={() => setLeaveOpen(false)}
        actions={
          <>
            <Button appearance="primary" icon={<DoorOpen />} onClick={() => void leave()}>
              Leave
            </Button>
            <Button disabled={!canAct || Boolean(snap.vote)} onClick={() => void proposeEnd()}>
              Ask to end it for everyone
            </Button>
            <Button appearance="subtle" onClick={() => setLeaveOpen(false)}>
              Stay
            </Button>
          </>
        }
      >
        <p>You can leave whenever you like; the others keep playing. To come back you'll need an invite link again.</p>
        <p className="t-secondary">
          Ending for everyone asks each person privately. The table closes only if everyone agrees.
        </p>
      </Dialog>
      <Dialog
        open={closeOpen}
        title="Close the table?"
        onClose={() => setCloseOpen(false)}
        actions={
          <>
            <Button appearance="primary" onClick={() => void closeLocal()}>
              Close table
            </Button>
            <Button onClick={() => setCloseOpen(false)}>Keep playing</Button>
          </>
        }
      >
        <p>This clears the names and every card you've seen. Nothing is kept.</p>
      </Dialog>
    </ShellContext.Provider>
  );
}

// ---------------------------------------------------------------- announcements, notices and sound

function describe(s: RoomSnapshot): string | null {
  const c = s.center;
  if (c.kind === "card") {
    const card = cardById[c.cardId];
    return `${deckById[card.deck].name} card. ${card.title ? `${card.title}. ` : ""}${card.text}`;
  }
  if (c.kind === "closing") return "Closing. Anything worth taking with you? Or simply call it a day.";
  if (c.kind === "idle") return "Back to the decks.";
  const r = s.round;
  if (!r) return null;
  if (r.kind === "mind") {
    const how = s.transport === "online" ? "Pick privately." : "Pick one silently, then say it together.";
    return `Mind reading. ${mindById[r.itemId].prompt} ${how}`;
  }
  if (r.kind === "curiosity") {
    return `Follow your curiosity: three cards face down. ${r.options.map((o) => cardById[o.cardId].teaser).join("; ")}.`;
  }
  if (r.status === "opt_in") return "An unexpected connection. Are you up for a pair?";
  const names = (r.pair ?? []).map((id) => s.members.find((m) => m.id === id)?.name ?? "Someone");
  const invite = r.inviteId ? pairById[r.inviteId] : null;
  return `${names.join(" and ")}: ${invite ? (r.lighter ? invite.lighter : invite.text) : ""}`;
}

function cueFor(s: RoomSnapshot): Cue {
  if (s.center.kind === "card") return "draw";
  if (s.round?.kind === "pair" && s.round.status === "revealed") return "pair";
  return "soft";
}

function useTableEffects() {
  const { snap, online, isOnline } = useTableApi();
  const { sound } = usePrefs();
  const prev = useRef<RoomSnapshot | null>(null);
  const seenNotice = useRef<string | null>(snap.notice?.id ?? null);
  const prevConnection = useRef(online?.connection);

  useEffect(() => {
    const before = prev.current;
    prev.current = snap;
    if (!before) return;
    if (snap.notice && snap.notice.id !== seenNotice.current) {
      seenNotice.current = snap.notice.id;
      toast(snap.notice.text);
      announce(snap.notice.text);
    }
    if (snap.seq !== before.seq) {
      const text = describe(snap);
      if (text) announce(text);
      if (sound) playCue(cueFor(snap));
    } else if (
      snap.round?.kind === "mind" &&
      snap.round.status === "revealed" &&
      before.round?.id === snap.round.id &&
      before.round.status !== "revealed"
    ) {
      announce(`Revealed. ${mindById[snap.round.itemId].followUp}`);
      if (sound) playCue("reveal");
    }
    if (isOnline) {
      const had = new Set(before.members.map((m) => m.id));
      const has = new Set(snap.members.map((m) => m.id));
      for (const m of snap.members) if (!had.has(m.id) && !m.isMe) toast(`${m.name} joined the table.`);
      for (const m of before.members) if (!has.has(m.id) && !m.isMe) announce(`${m.name} left the table.`);
      if (before.me && snap.me && !before.me.isHost && snap.me.isHost) toast("You now handle invites for this table.");
    }
  }, [snap, sound, isOnline]);

  useEffect(() => {
    const c = online?.connection;
    if (c === prevConnection.current) return;
    const was = prevConnection.current;
    prevConnection.current = c;
    if (c === "offline") announce("You're offline. Your last confirmed view is still here.");
    else if (c === "reconnecting") announce("Reconnecting to the table.");
    else if (c === "live" && (was === "reconnecting" || was === "offline")) announce("Back at the table.");
  }, [online?.connection]);
}

// ---------------------------------------------------------------- live region and toasts

function LiveRegion() {
  const a = useAnnouncement();
  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true">
      {a.text}
      {a.n % 2 ? "\u00a0" : ""}
    </div>
  );
}

function Toaster() {
  const list = useToasts();
  return (
    <div className="toaster" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={cx("toast", t.intent === "error" && "toast--error")}>
          <span className="toast__icon" aria-hidden="true">
            {t.intent === "error" ? <XCircle /> : t.text.startsWith("You're offline") ? <WifiOff /> : <Info />}
          </span>
          <p>{t.text}</p>
        </div>
      ))}
    </div>
  );
}
