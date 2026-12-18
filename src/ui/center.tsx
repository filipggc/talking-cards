import { DoorOpen, Link2, RotateCcw, Shuffle, Sunset, Waypoints } from "lucide-react";
import { cardById, deckById, decks, stageById } from "../domain/content.ts";
import type { CenterView } from "../domain/snapshot.ts";
import type { DeckId } from "../domain/types.ts";
import { usePrefs } from "../app/stores.ts";
import { Button, cx } from "./kit.tsx";
import { bandColor, DeckBack, DeckEmblem, deckIcons } from "./deck-art.tsx";
import { useTableApi } from "./table-context.tsx";
import { Arrive, CardFace, FlipIn, IvorySurface, cardWidth, useFocusOnArrival } from "./surfaces.tsx";
import type { CenterBox } from "./table-surface.tsx";
import { RoundView } from "./rounds.tsx";
import { InviteBox } from "./invite.tsx";
import { useShell } from "./shell-context.ts";

export function CenterStage(box: CenterBox) {
  const { snap, needTwo } = useTableApi();
  const center = snap.center;
  if (needTwo && center.kind === "idle") return <Lobby box={box} />;
  switch (center.kind) {
    case "idle":
      return <DeckCluster {...box} />;
    case "card":
      return <DrawnCard center={center} box={box} />;
    case "round":
      return snap.round ? <RoundView round={snap.round} box={box} /> : <DeckCluster {...box} />;
    case "closing":
      return <Closing box={box} />;
  }
}

// ---------------------------------------------------------------- idle: the decks

function DeckCluster({ w, h, compact }: CenterBox) {
  const { snap, run, canAct, myTurn, turnHolder } = useTableApi();
  const heading = myTurn
    ? turnHolder?.isMe
      ? "Your turn. What are we curious about?"
      : "What are we curious about?"
    : `${turnHolder?.name ?? "Someone else"} is choosing a deck`;
  const suggested: DeckId[] = snap.mode === "journey" ? stageById[snap.stage].decks : [];
  const gap = compact ? 8 : 12;
  const headingH = 44;
  const cols = compact ? 2 : 4;
  const tileW = compact
    ? Math.floor((w - gap) / 2)
    : Math.floor(Math.max(56, Math.min((w - gap * 3) / 4, ((h - headingH - gap * 2) / 2) * 0.74, 128)));
  const tileH = compact ? 56 : Math.round(tileW / 0.74);

  return (
    <div className="stack gap-m" style={{ alignItems: "center", width: "100%" }}>
      <h2 className={cx("on-felt t-display", compact ? "t-subtitle1" : "t-title3")} aria-live="polite">
        {heading}
      </h2>
      <ul className="deck-grid" style={{ gridTemplateColumns: `repeat(${cols}, ${tileW}px)`, gap }}>
        {decks.map((d) => (
          <li key={d.id} className="deck-slot" style={{ width: tileW, height: tileH }}>
            <DeckTile
              deck={d.id}
              status={snap.decks[d.id]}
              suggested={suggested.includes(d.id)}
              compact={compact}
              disabled={!canAct || !myTurn}
              emblem={Math.round(Math.min(48, tileW * 0.4))}
              onDraw={(el) => void run({ type: "draw", deck: d.id }, el)}
              onReshuffle={() => void run({ type: "reshuffle", deck: d.id })}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

function DeckTile({
  deck,
  status,
  suggested,
  compact,
  disabled,
  emblem,
  onDraw,
  onReshuffle,
}: {
  deck: DeckId;
  status: { total: number; left: number };
  suggested: boolean;
  compact: boolean;
  disabled: boolean;
  emblem: number;
  onDraw: (el: HTMLElement) => void;
  onReshuffle: () => void;
}) {
  const d = deckById[deck];
  const Icon = deckIcons[deck];
  const unavailable = status.total === 0;
  const spent = !unavailable && status.left === 0;
  const statusText = unavailable ? "Needs more depth" : spent ? "All seen · reshuffle" : `${status.left} left`;
  const label = unavailable
    ? `${d.name}: no cards at this depth`
    : spent
      ? `Reshuffle ${d.name}`
      : `Draw from ${d.name}, ${status.left} ${status.left === 1 ? "card" : "cards"} left`;
  const band = bandColor(deck);

  return (
    <>
      {!compact && <span aria-hidden="true" className="deck-shadow" style={{ background: band }} />}
      <button
        type="button"
        aria-label={label}
        disabled={unavailable || disabled}
        onClick={(e) => (spent ? onReshuffle() : onDraw(e.currentTarget))}
        className="deck-tile felt-focus"
      >
        <DeckBack deck={deck} />
        {compact ? (
          <span className="deck-tile__compact" style={{ background: `${band}e6` }}>
            <Icon strokeWidth={1.75} aria-hidden="true" />
            <span className="stack" style={{ minWidth: 0 }}>
              <span className="t-caption1" style={{ fontWeight: 600 }}>
                {d.name}
              </span>
              <span className="t-caption1">{statusText}</span>
            </span>
          </span>
        ) : (
          <>
            <DeckEmblem deck={deck} size={emblem} className="deck-tile__emblem" />
            {spent && <RotateCcw aria-hidden="true" className="deck-tile__reshuffle" size={16} strokeWidth={2} />}
            <span className="deck-tile__band" style={{ background: band }}>
              <span className="t-caption1" style={{ fontWeight: 600 }}>
                {d.name}
              </span>
              <span className="t-caption1">{statusText}</span>
            </span>
          </>
        )}
      </button>
      {suggested && <span className="badge-suggested deck-badge">Suggested</span>}
    </>
  );
}

// ---------------------------------------------------------------- a card

function DrawnCard({ center, box }: { center: Extract<CenterView, { kind: "card" }>; box: CenterBox }) {
  const { snap, run, canAct, isOnline, myTurn, ownsCard } = useTableApi();
  const { focus } = usePrefs();
  const card = cardById[center.cardId];
  const width = cardWidth(box, focus);
  const ref = useFocusOnArrival<HTMLElement>(snap.seq);
  const enoughForPair = snap.members.length >= 2;
  const others = center.others.map((id) => cardById[id]).filter(Boolean);
  const choice = center.choices ? choiceSummary(center.choices, center.cardId) : null;

  return (
    <div className="stack gap-m" style={{ alignItems: "center" }}>
      {center.note && <p className="on-felt t-body1-strong">{center.note}</p>}
      <FlipIn seq={snap.seq} width={width} deck={card.deck}>
        <CardFace surfaceRef={ref} card={card} width={width}>
          {card.action === "choose-deck" && (
            <Button size="small" className="on-ivory" icon={<Shuffle />} disabled={!canAct} onClick={() => void run({ type: "clear" })}>
              Choose a different deck
            </Button>
          )}
          {card.action === "pair" && enoughForPair && (
            <Button
              size="small"
              className="on-ivory"
              icon={<Waypoints />}
              disabled={!canAct || !(myTurn || ownsCard)}
              onClick={() => void run({ type: "start-round", kind: "pair" })}
            >
              {isOnline ? "Find a willing pair" : "Draw a willing pair"}
            </Button>
          )}
        </CardFace>
      </FlipIn>
      {choice && <p className="on-felt-soft t-caption1">{choice}</p>}
      {others.length > 0 && (
        <div className="row wrap gap-s" style={{ justifyContent: "center" }}>
          <span className="on-felt-soft t-caption1">Still face down:</span>
          {others.map((c) => (
            <Button
              key={c.id}
              size="small"
              className="on-felt-btn"
              disabled={!canAct}
              aria-label={`Turn over “${c.teaser}” from ${deckById[c.deck].name} instead`}
              onClick={(e) => void run({ type: "open-card", cardId: c.id }, e.currentTarget)}
            >
              {c.teaser}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

function choiceSummary(choices: { cardIds: string[]; counts: number[] }, cardId: string) {
  const i = choices.cardIds.indexOf(cardId);
  if (i < 0) return null;
  const n = choices.counts[i] ?? 0;
  const best = Math.max(...choices.counts);
  if (best === 0) return "Nobody picked, so chance decided.";
  const tied = choices.counts.filter((c) => c === best).length > 1;
  return `Picked by ${n} ${n === 1 ? "person" : "people"}${tied ? " · a tie, settled by chance" : ""}.`;
}

// ---------------------------------------------------------------- lobby (online, waiting for a second person)

function Lobby({ box }: { box: CenterBox }) {
  const { snap } = useTableApi();
  const { openInvite } = useShell();
  const width = cardWidth(box);
  const host = snap.members.find((m) => m.isHost);
  const ref = useFocusOnArrival<HTMLElement>(snap.seq);
  return (
    <Arrive seq={snap.seq}>
      <IvorySurface surfaceRef={ref} width={width} label="Waiting for others">
        <p className="t-caption1 soft">The table is open</p>
        <p className="prompt" style={{ fontSize: Math.max(22, Math.min(30, width / 18)), lineHeight: 1.2 }}>
          Make yourself comfortable.
        </p>
        <p className="t-subtitle2 t-display">Share what you want. Pass whenever you like.</p>
        {snap.me?.isHost ? (
          <div className="stack gap-s tint" style={{ padding: "12px 16px" }}>
            <InviteBox compact />
          </div>
        ) : (
          <p className="t-body1 soft">
            Waiting for others to arrive. {host && !host.isMe ? `${host.name} has the invite link.` : null}
          </p>
        )}
        <p className="t-caption1 soft">Cards appear once at least two people are here.</p>
        {snap.me?.isHost && (
          <div className="row">
            <Button size="small" className="on-ivory" icon={<Link2 />} onClick={openInvite}>
              Invite options
            </Button>
          </div>
        )}
      </IvorySurface>
    </Arrive>
  );
}

// ---------------------------------------------------------------- closing

function Closing({ box }: { box: CenterBox }) {
  const { snap, run, canAct, isOnline } = useTableApi();
  const { closeLocal, requestLeave } = useShell();
  const ref = useFocusOnArrival<HTMLElement>(snap.seq);
  const width = cardWidth(box);
  return (
    <div className="stack gap-m" style={{ alignItems: "center" }}>
      <Arrive seq={snap.seq}>
        <IvorySurface surfaceRef={ref} width={width} label="Closing">
          <p className="row gap-s t-body1-strong soft">
            <Sunset size={16} aria-hidden="true" /> Closing
          </p>
          <p className="t-title2 t-display">Anything worth taking with you?</p>
          <p className="t-subtitle1 t-display" style={{ fontWeight: 400 }}>
            Or simply call it a day.
          </p>
          <div className="tint" style={{ padding: "12px 16px" }}>
            <p className="t-caption1 soft">One optional reflection</p>
            <p className="t-subtitle1 t-display">What surprised you today?</p>
          </div>
        </IvorySurface>
      </Arrive>
      <div className="row wrap gap-s" style={{ justifyContent: "center" }}>
        <Button size="small" className="on-felt-btn" disabled={!canAct} onClick={() => void run({ type: "clear" })}>
          Keep playing
        </Button>
        {isOnline ? (
          <Button size="small" className="on-felt-primary" icon={<DoorOpen />} onClick={requestLeave}>
            Leave the table
          </Button>
        ) : (
          <Button size="small" className="on-felt-primary" onClick={closeLocal}>
            Close the table
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- welcome

/** Arrival: the tagline over a fan of the eight decks the table will offer. */
export function WelcomeCenter({ w, h, compact }: CenterBox) {
  const cardW = compact ? 40 : Math.max(44, Math.min(72, w / 9));
  const cardH = cardW * 1.38;
  const fontSize = Math.max(22, Math.min(40, w / 16, h / 7));
  return (
    <div className="stack gap-xxl" style={{ alignItems: "center", textAlign: "center" }}>
      <p className="on-felt prompt" style={{ fontSize, lineHeight: 1.18, letterSpacing: "-0.015em" }}>
        A little less meeting.
        <br />
        A little more meeting each other.
      </p>
      <div aria-hidden="true" className="fan" style={{ width: cardW * 6.4, height: cardH * 1.3 }}>
        {decks.map((d, i) => (
          <span
            key={d.id}
            className="fan__card"
            style={{
              width: cardW,
              height: cardH,
              marginLeft: -cardW / 2,
              transform: `rotate(${(i - 3.5) * 12}deg)`,
              animationDelay: `${150 + i * 40}ms`,
            }}
          >
            <DeckBack deck={d.id} />
            <DeckEmblem deck={d.id} size={cardW * 0.5} className="fan__emblem" />
          </span>
        ))}
      </div>
    </div>
  );
}
