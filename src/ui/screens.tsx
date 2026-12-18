import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, DoorOpen, LogIn, MonitorUp, Users } from "lucide-react";
import { cleanName } from "../domain/rules.ts";
import type { Level, Mode, Playfulness, SessionLength } from "../domain/types.ts";
import type { TableTransport } from "../domain/snapshot.ts";
import { config, onlineAvailable } from "../app/config.ts";
import { messageFor } from "../app/messages.ts";
import { loadOnline } from "../app/online-loader.ts";
import { parseInvite } from "../transport/storage.ts";
import { Button, MessageBar, Spinner, TextField } from "./kit.tsx";
import { TableSurface } from "./table-surface.tsx";
import { WelcomeCenter } from "./center.tsx";
import { DepthField, LengthField, ModeField, PeopleEditor, PlayfulnessField, SpokenDepthField, ToneField, TurnsField } from "./fields.tsx";
import { useTableApi } from "./table-context.tsx";
import { Turnstile } from "./turnstile.tsx";

export interface Notice {
  intent: "info" | "warning" | "error" | "success";
  text: string;
  retry?: boolean;
}

function Felt({ children }: { children?: React.ReactNode }) {
  return (
    <div className="split__visual">
      <TableSurface members={[]}>{(box) => children ?? <WelcomeCenter {...box} />}</TableSurface>
    </div>
  );
}

function HowItWorks() {
  return (
    <details className="disclosure">
      <summary>How it works</summary>
      <ul className="stack gap-xs t-secondary" style={{ paddingLeft: 20, marginTop: 8 }}>
        <li>Talk in your Teams, Zoom or Meet call as usual. This table never uses your camera or microphone.</li>
        <li>
          Online: share the invite link in your call chat. Up to 12 people join, each from their own browser, without
          signing in. Tables close after 4 hours and everything at them is deleted.
        </li>
        <li>Screen-share: one person shares this window and draws for the group. Nothing is kept.</li>
        <li>Share what you want. Pass whenever you like. You don't need to explain.</li>
      </ul>
    </details>
  );
}

export function Busy({ text }: { text: string }) {
  return (
    <div className="screen split">
      <Felt />
      <section className="split__panel panel" aria-busy="true">
        <div className="row gap-m" role="status">
          <Spinner />
          <p className="t-subtitle2">{text}</p>
        </div>
      </section>
    </div>
  );
}

export function Welcome({
  notice,
  canReturn,
  onCreate,
  onLocal,
  onJoin,
  onRetry,
  onReturn,
}: {
  notice?: Notice;
  canReturn: boolean;
  onCreate: () => void;
  onLocal: () => void;
  onJoin: (token: string) => void;
  onRetry: () => void;
  onReturn: () => void;
}) {
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const token = parseInvite(link);
    if (!token) return setLinkError("That doesn't look like a Talking Cards invite link.");
    onJoin(token);
  };

  return (
    <div className="screen split">
      <Felt />
      <section id="table-work" tabIndex={-1} className="split__panel panel" aria-labelledby="welcome-title" style={{ outline: "none" }}>
        <div className="stack gap-xs">
          <h1 id="welcome-title" className="t-title2 t-display">
            Talking Cards
          </h1>
          <p className="t-subtitle2 t-secondary" style={{ fontWeight: 400 }}>
            A shared table for conversations alongside your video call.
          </p>
        </div>
        {notice && (
          <MessageBar
            intent={notice.intent}
            action={
              notice.retry ? (
                <Button size="small" onClick={onRetry}>
                  Try again
                </Button>
              ) : undefined
            }
          >
            {notice.text}
          </MessageBar>
        )}
        {canReturn && !notice?.retry && (
          <MessageBar
            action={
              <Button size="small" appearance="primary" onClick={onReturn}>
                Return
              </Button>
            }
          >
            You still have a seat at an online table in this browser.
          </MessageBar>
        )}
        <div className="choice-cards">
          <div className="choice-card">
            <h2 className="t-subtitle2">Start an online table</h2>
            <p className="t-secondary">Everyone joins from their own browser with a link. No sign-in, no download.</p>
            <div className="row">
              <Button appearance="primary" size="large" icon={<Users />} disabled={!onlineAvailable} onClick={onCreate}>
                Start an online table
              </Button>
            </div>
            {!onlineAvailable && (
              <p className="t-caption1 t-muted">
                {config.standalone
                  ? "This single-file version is for screen sharing only."
                  : "Online tables aren't set up for this site yet. Screen-share mode works without them."}
              </p>
            )}
          </div>
          {onlineAvailable && (
            <form className="choice-card" onSubmit={submit}>
              <h2 className="t-subtitle2">Got an invite link?</h2>
              <TextField
                label="Invite link"
                value={link}
                autoComplete="off"
                spellCheck={false}
                error={linkError}
                onChange={(e) => {
                  setLink(e.target.value);
                  setLinkError(null);
                }}
              />
              <div className="row">
                <Button type="submit" icon={<LogIn />} disabled={!link.trim()}>
                  Join
                </Button>
              </div>
            </form>
          )}
          <div className="choice-card">
            <h2 className="t-subtitle2">Share your screen instead</h2>
            <p className="t-secondary">One person shares this window and draws for everyone. Nothing leaves this browser.</p>
            <div className="row">
              <Button size="large" icon={<MonitorUp />} onClick={onLocal}>
                Open a screen-share table
              </Button>
            </div>
          </div>
        </div>
        <HowItWorks />
      </section>
    </div>
  );
}

/** Screen-share setup. Runs inside the TableProvider of a fresh LocalTable. */
export function LocalSetup({ onOpen, onBack }: { onOpen: () => void; onBack: () => void }) {
  const { snap, run } = useTableApi();
  return (
    <div className="screen split">
      <div className="split__visual">
        <TableSurface members={snap.members} label="Around the table (names on this screen only)">
          {(box) => <WelcomeCenter {...box} />}
        </TableSurface>
      </div>
      <section id="table-work" tabIndex={-1} className="split__panel panel" aria-labelledby="setup-title" style={{ outline: "none" }}>
        <div className="row">
          <Button appearance="subtle" icon={<ArrowLeft />} onClick={onBack}>
            Back
          </Button>
        </div>
        <h1 id="setup-title" className="t-title3 t-display">
          Set the table
        </h1>
        <MessageBar>
          Screen-share mode: share this window in your call. The names below are typed here and shown only on this screen;
          nobody else connects.
        </MessageBar>
        <PeopleEditor idPrefix="setup" />
        <ModeField name="setup-mode" value={snap.mode} onChange={(mode) => void run({ type: "set-mode", mode })} />
        {snap.mode === "journey" && (
          <LengthField name="setup-length" value={snap.sessionLength} onChange={(length) => void run({ type: "set-length", length })} />
        )}
        <SpokenDepthField
          name="setup-depth"
          value={snap.depthCap}
          onChange={(to) => void run(to > snap.depthCap ? { type: "raise-depth", to } : { type: "lower-depth", to })}
        />
        <PlayfulnessField
          name="setup-play"
          value={snap.playfulness}
          onChange={(playfulness) => void run({ type: "set-playfulness", playfulness })}
        />
        <blockquote className="quote">Share what you want. Pass whenever you like. You don't need to explain.</blockquote>
        <Button appearance="primary" size="large" icon={<DoorOpen />} onClick={onOpen}>
          Open the table
        </Button>
        <HowItWorks />
      </section>
    </div>
  );
}

/** Start or join an online table: a nickname and a colour, nothing else about you. */
export function OnlineForm({
  kind,
  token,
  notice,
  onOpened,
  onBack,
}: {
  kind: "create" | "join";
  token?: string;
  notice?: Notice;
  onOpened: (table: TableTransport) => void;
  onBack: () => void;
}) {
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [tone, setTone] = useState(() => Math.floor(Math.random() * 12));
  const [mode, setMode] = useState<Mode>("free-play");
  const [sessionLength, setLength] = useState<SessionLength>(30);
  const [playfulness, setPlayfulness] = useState<Playfulness>("mixed");
  const [depth, setDepth] = useState<Level>(2);
  const [turns, setTurns] = useState(true);
  const [needsCheck, setNeedsCheck] = useState(Boolean(config.turnstileSiteKey));
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Notice | null>(notice ?? null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!config.turnstileSiteKey || !loadOnline) return;
    let live = true;
    loadOnline()
      .then((m) => m.hasGuestSession())
      .then((has) => live && setNeedsCheck(!has))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = cleanName(name);
    if (!clean.ok) {
      setNameError(clean.reason === "empty" ? "Enter a name or nickname." : messageFor(clean.reason === "long" ? "name_long" : "name_invalid"));
      nameRef.current?.focus();
      return;
    }
    if (needsCheck && !captcha) return setError({ intent: "warning", text: messageFor("captcha_needed") });
    if (!loadOnline) return setError({ intent: "error", text: messageFor("not_configured") });
    setBusy(true);
    setError(null);
    try {
      const m = await loadOnline();
      const captchaToken = captcha ?? undefined;
      const res =
        kind === "create"
          ? await m.createTable({ name: clean.name, tone, settings: { mode, sessionLength, playfulness, depth, turns }, captchaToken })
          : await m.joinTable({ token: token ?? "", name: clean.name, tone, captchaToken });
      if (res.ok) return onOpened(res.table);
      if (res.code === "name_taken" || res.code === "name_invalid") {
        setNameError(messageFor(res.code));
        nameRef.current?.focus();
      } else {
        setError({ intent: "error", text: messageFor(res.code) });
      }
      // A check token works once; a new one is needed only if sign-in hasn't happened yet.
      if (captcha) {
        setCaptcha(null);
        setCaptchaKey((k) => k + 1);
      }
      if (config.turnstileSiteKey) setNeedsCheck(!(await m.hasGuestSession()));
    } catch {
      setError({ intent: "error", text: messageFor("network") });
    } finally {
      setBusy(false);
    }
  };

  const create = kind === "create";
  return (
    <div className="screen split">
      <Felt />
      <section id="table-work" tabIndex={-1} className="split__panel panel" aria-labelledby="form-title" style={{ outline: "none" }}>
        <div className="row">
          <Button appearance="subtle" icon={<ArrowLeft />} onClick={onBack}>
            Back
          </Button>
        </div>
        <div className="stack gap-xs">
          <h1 id="form-title" className="t-title3 t-display">
            {create ? "Start an online table" : "Join the table"}
          </h1>
          <p className="t-secondary">Make yourself comfortable. Share what you want. Pass whenever you like.</p>
        </div>
        <form className="stack gap-xxl" onSubmit={(e) => void submit(e)} noValidate>
          <TextField
            label="Your name"
            inputRef={nameRef}
            value={name}
            maxLength={24}
            autoComplete="nickname"
            required
            error={nameError}
            hint="Shown to everyone at the table. A nickname is fine."
            onChange={(e) => {
              setName(e.target.value);
              setNameError(null);
            }}
          />
          <ToneField name="form-tone" value={tone} onChange={setTone} preview={name} />
          {create && (
            <>
              <ModeField name="form-mode" value={mode} onChange={setMode} />
              {mode === "journey" && <LengthField name="form-length" value={sessionLength} onChange={setLength} />}
              <TurnsField name="form-turns" value={turns} onChange={setTurns} />
              <div className="stack gap-xs">
                <DepthField name="form-depth" value={depth} onChange={setDepth} max={2} />
                <p className="fui-field__hint">“Open to depth” can be asked for at the table. It needs everyone's private yes.</p>
              </div>
              <PlayfulnessField name="form-play" value={playfulness} onChange={setPlayfulness} />
            </>
          )}
          <details className="disclosure">
            <summary>What others can see</summary>
            <ul className="stack gap-xs t-secondary" style={{ paddingLeft: 20, marginTop: 8 }}>
              <li>Your name, colour and seat; the cards on the table; and Follow Your Curiosity picks.</li>
              <li>
                Never your private answers or your yes/no in group checks, not even to the person who started the table.
                Only unnamed totals.
              </li>
              <li>
                This browser keeps a guest key, so a refresh puts you back in your seat. Leaving the table clears it. There's
                no account and nothing about you beyond your nickname.
              </li>
              <li>Tables close after 4 hours, and everything at them is deleted.</li>
            </ul>
          </details>
          {needsCheck && config.turnstileSiteKey && (
            <Turnstile key={captchaKey} siteKey={config.turnstileSiteKey} onToken={setCaptcha} />
          )}
          {error && <MessageBar intent={error.intent}>{error.text}</MessageBar>}
          <div className="row gap-m">
            <Button type="submit" appearance="primary" size="large" disabled={busy}>
              {busy ? <Spinner /> : null}
              {create ? "Create the table" : "Take a seat"}
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}

const ENDINGS: Record<string, [string, string]> = {
  left: ["You've left the table.", "Thanks for being there. The others can keep going."],
  ended: ["The table has closed.", "Everyone agreed to end it, and everything at the table has been deleted."],
  expired: ["This table has closed.", "Tables close 4 hours after they start, and everything at them is deleted."],
  gone: ["This table isn't available any more.", "It may have closed, or you're no longer seated at it."],
  "signed-out": ["Your guest session ended.", "Open the invite link again to rejoin, if the table is still open."],
};

export function Ended({
  reason,
  unconfirmed,
  onCreate,
  onHome,
}: {
  reason: string;
  unconfirmed?: boolean;
  onCreate: () => void;
  onHome: () => void;
}) {
  const [title, body] = ENDINGS[reason] ?? ENDINGS.gone;
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="screen split">
      <Felt />
      <section className="split__panel panel" aria-labelledby="ended-title">
        <h1 id="ended-title" ref={ref} tabIndex={-1} className="t-title3 t-display" style={{ outline: "none" }}>
          {title}
        </h1>
        <p className="t-subtitle2 t-secondary" style={{ fontWeight: 400 }}>
          {body}
        </p>
        {unconfirmed && (
          <MessageBar intent="warning">
            The table didn't confirm that you left, because the connection dropped. Others may still see your seat until the
            table closes.
          </MessageBar>
        )}
        <div className="row wrap gap-s">
          {onlineAvailable && (
            <Button appearance="primary" icon={<Users />} onClick={onCreate}>
              Start a new table
            </Button>
          )}
          <Button onClick={onHome}>Back to start</Button>
        </div>
      </section>
    </div>
  );
}
