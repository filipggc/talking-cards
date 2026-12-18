import { useEffect, useState, type FormEvent } from "react";
import { Brain, Check, Shuffle, Waypoints } from "lucide-react";
import { cardById, deckById, mindById, pairById } from "../domain/content.ts";
import type { CuriosityRound, MindRound, PairRound, RoundView as Round } from "../domain/snapshot.ts";
import { Avatar, Button, Checkbox, cx } from "./kit.tsx";
import { bandColor, DeckBack, DeckLabel, promptSize } from "./deck-art.tsx";
import { useTableApi } from "./table-context.tsx";
import { Arrive, IvorySurface, cardWidth, useFocusOnArrival } from "./surfaces.tsx";
import type { CenterBox } from "./table-surface.tsx";

const LETTERS = "ABCD";
const LATE = "You arrived after this began. You'll be in the next one.";

export function RoundView({ round, box }: { round: Round; box: CenterBox }) {
  switch (round.kind) {
    case "mind":
      return <MindReading round={round} box={box} />;
    case "curiosity":
      return <Curiosity round={round} box={box} />;
    case "pair":
      return round.status === "opt_in" ? <PairOptIn round={round} box={box} /> : <PairReveal round={round} box={box} />;
  }
}

function ReadyLine({ done, total, noun }: { done: number; total: number; noun: string }) {
  return (
    <div className="row wrap gap-s">
      <ul className="ready-dots" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <li key={i} className={i < done ? "done" : undefined} />
        ))}
      </ul>
      <p className="t-caption1 soft" role="status">
        {done} of {total} {noun}
        {done < total ? ". A few choices are still open. Take your time." : "."}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- Mind reading

function MindReading({ round, box }: { round: MindRound; box: CenterBox }) {
  const { snap, isOnline } = useTableApi();
  const item = mindById[round.itemId];
  const width = cardWidth(box);
  const ref = useFocusOnArrival<HTMLElement>(snap.seq);
  return (
    <div className="stack gap-m" style={{ alignItems: "center" }}>
      <Arrive seq={snap.seq}>
        <IvorySurface surfaceRef={ref} width={width} label="Mind reading">
          <DeckLabel deck={item.deck} text="Mind reading" icon={Brain} />
          <p className="prompt" style={{ fontSize: promptSize(width, item.prompt.length) * 0.9, lineHeight: 1.22 }}>
            {item.prompt}
          </p>
          {isOnline ? <OnlineMind key={round.id} round={round} /> : <LocalMind round={round} />}
        </IvorySurface>
      </Arrive>
      {isOnline ? <OnlineMindActions round={round} /> : <LocalMindActions round={round} />}
    </div>
  );
}

function OptionList({ round }: { round: MindRound }) {
  const item = mindById[round.itemId];
  return (
    <ol className="mind-options" style={{ listStyle: "none" }}>
      {item.options.map((o, i) => (
        <li key={o.id} className="mind-option">
          <span className="mind-letter" style={{ background: bandColor(item.deck) }} aria-hidden="true">
            {LETTERS[i]}
          </span>
          <span className="t-body1-strong">{o.label}</span>
        </li>
      ))}
    </ol>
  );
}

/** Screen-share: everyone picks silently and says it together; nothing is collected. */
function LocalMind({ round }: { round: MindRound }) {
  const item = mindById[round.itemId];
  return (
    <>
      <OptionList round={round} />
      {round.status === "revealed" ? (
        <p className="t-subtitle1 t-display">{item.followUp}</p>
      ) : (
        <p className="t-caption1 soft">Everyone picks one silently, then says it together.</p>
      )}
    </>
  );
}

function LocalMindActions({ round }: { round: MindRound }) {
  const { run } = useTableApi();
  const [count, setCount] = useState(3);
  useEffect(() => {
    if (round.status !== "count") return;
    setCount(3);
    const timers = [
      window.setTimeout(() => setCount(2), 800),
      window.setTimeout(() => setCount(1), 1600),
      window.setTimeout(() => void run({ type: "close-round", roundId: round.id }), 2400),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [round.status, round.id, run]);

  return (
    <div className="row" style={{ minHeight: 40 }}>
      {round.status === "input" && (
        <Button className="on-felt-primary" onClick={() => void run({ type: "close-round", roundId: round.id })}>
          Reveal together
        </Button>
      )}
      {round.status === "count" && (
        <p key={count} aria-hidden="true" className="on-felt countdown">
          {count}
        </p>
      )}
      {round.status === "revealed" && <p className="on-felt t-subtitle2">Say it out loud, together.</p>}
    </div>
  );
}

/** Online: a private answer, an explicit choice to include it, and an unnamed tally at the reveal. */
function OnlineMind({ round }: { round: MindRound }) {
  const { run, canAct } = useTableApi();
  const item = mindById[round.itemId];
  const mine = round.mine;
  const [editing, setEditing] = useState(mine?.status === "pending");
  const [choice, setChoice] = useState<string | null>(mine?.choice ?? null);
  const [share, setShare] = useState(mine?.share ?? true);
  const [sending, setSending] = useState(false);
  const color = bandColor(item.deck);

  if (round.status === "revealed" && round.result) {
    const counts = round.result.counts;
    const shared = round.result.shared;
    const max = Math.max(1, ...Object.values(counts));
    return (
      <div className="stack gap-m">
        <div className="stack gap-s" role="group" aria-label="What the table chose">
          {item.options.map((o, i) => {
            const n = counts[o.id] ?? 0;
            return (
              <div key={o.id} className="bar">
                <span className="row gap-s">
                  <span className="mind-letter" style={{ background: color }} aria-hidden="true">
                    {LETTERS[i]}
                  </span>
                  <span className="t-body1-strong">{o.label}</span>
                </span>
                <span className="t-body1-strong">
                  {n}
                  <span className="sr-only">{n === 1 ? " answer" : " answers"}</span>
                </span>
                <span className="bar__track" aria-hidden="true">
                  <span className="bar__fill" style={{ display: "block", width: `${(n / max) * 100}%`, background: color }} />
                </span>
              </div>
            );
          })}
        </div>
        <p className="t-caption1 soft">
          {shared === 0
            ? "Nobody included an answer this time. That's fine too."
            : `${shared} ${shared === 1 ? "answer" : "answers"} included. Names are never shown.`}
        </p>
        <p className="t-subtitle1 t-display">{item.followUp}</p>
      </div>
    );
  }

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!choice) return;
    setSending(true);
    const res = await run({ type: "answer", roundId: round.id, choice, share });
    setSending(false);
    if (res.ok) setEditing(false);
  };
  const pass = async () => {
    setSending(true);
    const res = await run({ type: "answer", roundId: round.id, choice: null, share: false });
    setSending(false);
    if (res.ok) {
      setChoice(null);
      setEditing(false);
    }
  };

  let body;
  if (!round.inRoster || !mine) {
    body = (
      <>
        <OptionList round={round} />
        <p className="t-body1 soft">{LATE}</p>
      </>
    );
  } else if (editing || mine.status === "pending") {
    body = (
      <form className="stack gap-m" onSubmit={send}>
        <fieldset>
          <legend className="sr-only">Your private answer</legend>
          <div className="mind-options">
            {item.options.map((o, i) => (
              <label key={o.id} className="mind-option">
                <input
                  type="radio"
                  name={`mind-${round.id}`}
                  value={o.id}
                  checked={choice === o.id}
                  onChange={() => setChoice(o.id)}
                />
                <span className="mind-letter" style={{ background: color }} aria-hidden="true">
                  {LETTERS[i]}
                </span>
                <span className="t-body1-strong">{o.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Checkbox
          label="Include my answer in the reveal"
          hint="It appears only in an unnamed tally."
          checked={share}
          onChange={setShare}
        />
        <p className="t-caption1 soft">
          Your answer stays hidden until the reveal. You choose whether to include it.
          {round.rosterCount <= 3 && " With only a few people, others may be able to work out answers from the tally."}
        </p>
        <div className="row wrap gap-s">
          <Button type="submit" className="on-ivory-primary" disabled={!choice || sending || !canAct}>
            Lock in my answer
          </Button>
          <Button className="on-ivory" disabled={sending || !canAct} onClick={() => void pass()}>
            Pass
          </Button>
        </div>
      </form>
    );
  } else {
    const label = item.options.find((o) => o.id === mine.choice)?.label;
    const letter = LETTERS[item.options.findIndex((o) => o.id === mine.choice)];
    body = (
      <div className="tint stack gap-xs" style={{ padding: "10px 14px" }}>
        <p className="t-body1-strong">{mine.status === "passed" ? "You passed this one." : `Locked in: ${letter} · ${label}`}</p>
        <p className="t-caption1 soft">
          {mine.status === "passed"
            ? "Nothing of yours will appear in the reveal."
            : mine.share
              ? "Only you can see this. It will be part of the unnamed tally."
              : "Only you can see this. It won't appear in the reveal."}
        </p>
        <div className="row">
          <Button size="small" className="on-ivory" disabled={!canAct} onClick={() => setEditing(true)}>
            Change
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      {body}
      <ReadyLine done={round.doneCount} total={round.rosterCount} noun="ready" />
    </>
  );
}

function OnlineMindActions({ round }: { round: MindRound }) {
  const { run, canAct } = useTableApi();
  if (round.status === "revealed") {
    return (
      <Button size="small" className="on-felt-btn" disabled={!canAct} onClick={() => void run({ type: "clear" })}>
        Back to the decks
      </Button>
    );
  }
  return (
    <div className="row wrap gap-s" style={{ justifyContent: "center" }}>
      <Button
        size="small"
        className="on-felt-primary"
        disabled={!canAct || round.doneCount === 0}
        onClick={() => void run({ type: "close-round", roundId: round.id })}
      >
        Reveal with the answers in
      </Button>
      <Button size="small" className="on-felt-btn" disabled={!canAct} onClick={() => void run({ type: "cancel-round", roundId: round.id })}>
        Put it away
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------- Follow your curiosity

function Curiosity({ round, box }: { round: CuriosityRound; box: CenterBox }) {
  const { snap, run, canAct, isOnline, animates } = useTableApi();
  const headingRef = useFocusOnArrival<HTMLHeadingElement>(snap.seq);
  const gap = box.compact ? 8 : 16;
  const reserve = isOnline ? 170 : 130;
  const tileW = Math.floor(Math.max(72, Math.min((box.w - gap * 2) / 3, 200, (box.h - reserve) * 0.72)));
  const tileH = Math.round(tileW / 0.72);
  const byId = new Map(snap.members.map((m) => [m.id, m]));
  const animate = animates(snap.seq);

  return (
    <div className="stack gap-l" style={{ alignItems: "center" }}>
      <div className="stack gap-xs" style={{ alignItems: "center", textAlign: "center" }}>
        <h2 ref={headingRef} tabIndex={-1} className="on-felt t-title3 t-display" style={{ outline: "none" }}>
          Go where your curiosity takes you.
        </h2>
        {isOnline && <p className="on-felt-soft t-body1">Everyone can see these choices.</p>}
      </div>
      <ul className="cur-row" style={{ gap }}>
        {round.options.map((o, i) => {
          const card = cardById[o.cardId];
          const deck = deckById[card.deck];
          const voters = o.votes.map((id) => byId.get(id)).filter((m) => m !== undefined);
          const mine = round.myChoice === i;
          const label = isOnline
            ? `“${card.teaser}” from ${deck.name}, ${voters.length} ${voters.length === 1 ? "choice" : "choices"}`
            : `Turn over “${card.teaser}” from ${deck.name}`;
          return (
            <li key={o.cardId} className={cx(animate && "arrive")} style={{ width: tileW, animationDelay: `${i * 70}ms` }}>
              <div style={{ height: tileH, transform: `rotate(${(i - 1) * 2}deg)` }}>
                <button
                  type="button"
                  className="cur-card felt-focus"
                  aria-label={label}
                  aria-pressed={isOnline ? mine : undefined}
                  disabled={!canAct || (isOnline && !round.inRoster)}
                  onClick={(e) =>
                    void (isOnline
                      ? run({ type: "vote-option", roundId: round.id, index: mine ? null : i })
                      : run({ type: "pick-option", roundId: round.id, index: i }, e.currentTarget))
                  }
                >
                  <DeckBack deck={card.deck} />
                  <span className="cur-card__teaser" style={{ fontSize: Math.max(14, Math.min(20, tileW / 9)) }}>
                    {card.teaser}
                  </span>
                  <span className="cur-card__deck" style={{ background: bandColor(card.deck) }}>
                    {deck.name}
                  </span>
                </button>
              </div>
              {isOnline && (
                <div className="tokens">
                  {voters.map((m) => (
                    <Avatar key={m.id} name={m.name} tone={m.tone} size={24} />
                  ))}
                  <span className="sr-only">
                    {voters.length ? `Chosen by ${voters.map((m) => (m.isMe ? "you" : m.name)).join(", ")}` : "Nobody yet"}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="row wrap gap-s" style={{ justifyContent: "center" }}>
        {isOnline ? (
          <>
            <Button size="small" className="on-felt-primary" disabled={!canAct} onClick={() => void run({ type: "close-round", roundId: round.id })}>
              Turn over the most chosen
            </Button>
            <Button size="small" className="on-felt-btn" disabled={!canAct} onClick={() => void run({ type: "cancel-round", roundId: round.id })}>
              Put them back
            </Button>
          </>
        ) : (
          <>
            <Button
              size="small"
              className="on-felt-btn"
              icon={<Shuffle />}
              onClick={() =>
                void run({ type: "pick-option", roundId: round.id, index: Math.floor(Math.random() * round.options.length) })
              }
            >
              Let chance decide
            </Button>
            <Button size="small" className="on-felt-btn" onClick={() => void run({ type: "cancel-round", roundId: round.id })}>
              Put them back
            </Button>
          </>
        )}
      </div>
      {isOnline && !round.inRoster && <p className="on-felt-soft t-caption1">{LATE}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- The unexpected connection

/** Online: who is up for it stays private; only the number of answers is shown. */
function PairOptIn({ round, box }: { round: PairRound; box: CenterBox }) {
  const { snap, run, canAct } = useTableApi();
  const width = cardWidth(box);
  const ref = useFocusOnArrival<HTMLElement>(snap.seq);
  const mine = round.mine;
  const answer = (willing: boolean) => void run({ type: "willing", roundId: round.id, willing });

  return (
    <div className="stack gap-m" style={{ alignItems: "center" }}>
      <Arrive seq={snap.seq}>
        <IvorySurface surfaceRef={ref} width={width} label="An unexpected connection">
          <DeckLabel deck="behind-the-mask" text="An unexpected connection" icon={Waypoints} />
          <p className="prompt" style={{ fontSize: promptSize(width, 50) * 0.9, lineHeight: 1.22 }}>
            Up for a small invitation with one other person?
          </p>
          <p className="t-body1 soft">
            Two people are drawn from those who say yes. Your answer stays private, and both of you can still pass.
          </p>
          {!round.inRoster || !mine ? (
            <p className="t-body1 soft">{LATE}</p>
          ) : mine === "pending" ? (
            <div className="row wrap gap-s">
              <Button className="on-ivory-primary" icon={<Check />} disabled={!canAct} onClick={() => answer(true)}>
                I'm in
              </Button>
              <Button className="on-ivory" disabled={!canAct} onClick={() => answer(false)}>
                Not this time
              </Button>
            </div>
          ) : (
            <div className="tint row wrap gap-s" style={{ padding: "10px 14px", justifyContent: "space-between" }}>
              <p className="t-body1-strong">{mine === "willing" ? "You're in." : "You're sitting this one out."}</p>
              <Button size="small" className="on-ivory" disabled={!canAct} onClick={() => answer(mine !== "willing")}>
                {mine === "willing" ? "Sit this one out" : "Actually, I'm in"}
              </Button>
            </div>
          )}
          <ReadyLine done={round.doneCount} total={round.rosterCount} noun="answered" />
        </IvorySurface>
      </Arrive>
      <div className="row wrap gap-s" style={{ justifyContent: "center" }}>
        <Button size="small" className="on-felt-primary" disabled={!canAct} onClick={() => void run({ type: "close-round", roundId: round.id })}>
          Draw the pair now
        </Button>
        <Button size="small" className="on-felt-btn" disabled={!canAct} onClick={() => void run({ type: "cancel-round", roundId: round.id })}>
          Put it away
        </Button>
      </div>
    </div>
  );
}

function PairReveal({ round, box }: { round: PairRound; box: CenterBox }) {
  const { snap, run, canAct, isOnline } = useTableApi();
  const ref = useFocusOnArrival<HTMLElement>(snap.seq);
  const width = cardWidth(box);
  const invite = round.inviteId ? pairById[round.inviteId] : undefined;
  if (!invite || !round.pair) return null;
  const [a, b] = round.pair.map((id) => snap.members.find((m) => m.id === id));
  const text = round.lighter ? invite.lighter : invite.text;
  const meInPair = Boolean(snap.me && round.pair.includes(snap.me.memberId));

  return (
    <div className="stack gap-m" style={{ alignItems: "center" }}>
      <Arrive seq={snap.seq}>
        <IvorySurface surfaceRef={ref} width={width} label="An unexpected connection">
          <DeckLabel deck={invite.deck} text="An unexpected connection" icon={Waypoints} />
          <p className="t-title2 t-display">
            {a?.name ?? "Someone"} <span aria-hidden="true">&amp;</span>
            <span className="sr-only">and</span> {b?.name ?? "someone"}
          </p>
          <p className="prompt" style={{ fontSize: promptSize(width, text.length) * 0.85, lineHeight: 1.25 }}>
            {text}
          </p>
          <div className="card-foot">
            <p className="t-caption1 soft">Both of you can pass.</p>
            <div className="row wrap gap-s">
              <Button size="small" className="on-ivory" aria-pressed={round.lighter} disabled={!canAct} onClick={() => void run({ type: "pair-lighter" })}>
                Lighter version
              </Button>
              {isOnline && meInPair && (
                <Button size="small" className="on-ivory" disabled={!canAct} onClick={() => void run({ type: "pair-pass" })}>
                  Pass
                </Button>
              )}
            </div>
          </div>
        </IvorySurface>
      </Arrive>
      <Button size="small" className="on-felt-btn" icon={<Waypoints />} disabled={!canAct} onClick={() => void run({ type: "pair-redraw" })}>
        {snap.members.length > 2 ? "Draw a different pair" : "Try another invitation"}
      </Button>
    </div>
  );
}
