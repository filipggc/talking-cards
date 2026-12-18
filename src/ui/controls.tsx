import { Brain, ChevronRight, Feather, Focus, Forward, Layers, Shapes, SkipForward, Sparkles, WandSparkles, Waypoints } from "lucide-react";
import { depthOptions, stageById, stages } from "../domain/content.ts";
import type { MechanicId } from "../domain/types.ts";
import { prefs, usePrefs } from "../app/stores.ts";
import { Button } from "./kit.tsx";
import { useTableApi } from "./table-context.tsx";

/** Journey stages: a gentle arc you can stay in, skip, revisit or end early. No timers. */
export function JourneyBar() {
  const { snap, run, canAct, needTwo, roundOpen, isOnline, myTurn } = useTableApi();
  const { focus } = usePrefs();
  const index = stages.findIndex((s) => s.id === snap.stage);
  const current = stageById[snap.stage];
  const next = stages[index + 1];
  const count = current.invitations[snap.sessionLength];

  return (
    <nav aria-label="Journey stages" className="journey">
      <ol className="journey__stages" style={{ listStyle: "none" }}>
        {stages.map((s) => (
          <li key={s.id} className="row">
            <button
              type="button"
              className="tab"
              aria-current={s.id === snap.stage ? "step" : undefined}
              disabled={!canAct}
              onClick={() => s.id !== snap.stage && void run({ type: "set-stage", stage: s.id })}
            >
              {s.name}
            </button>
          </li>
        ))}
      </ol>
      {!focus && (
        <div className="journey__detail">
          <p className="grow">
            <span>{current.intent}</span>{" "}
            <span className="t-muted">
              About {count} {count === 1 ? "invitation" : "invitations"} in {snap.sessionLength} minutes.
            </span>
          </p>
          <div className="row wrap gap-s">
            {current.decks.length > 0 && (
              <Button
                appearance="primary"
                icon={<Sparkles />}
                disabled={!canAct || needTwo || (isOnline && roundOpen) || !myTurn}
                onClick={(e) => void run({ type: "draw-stage" }, e.currentTarget)}
              >
                Draw for {current.name}
              </Button>
            )}
            {next && (
              <Button disabled={!canAct} onClick={() => void run({ type: "set-stage", stage: next.id })}>
                Next: {next.name} <ChevronRight size={20} aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      )}
    </nav>
  );
}

/** Quiet secondary strip: the current invitation on the left, shared play on the right. */
export function ControlStrip() {
  const { snap, run, canAct, isOnline, needTwo, roundOpen, myTurn, ownsCard } = useTableApi();
  const { focus } = usePrefs();
  const active = snap.center.kind !== "idle" && snap.center.kind !== "closing";
  const suggested: MechanicId | undefined = snap.mode === "journey" ? stageById[snap.stage].mechanic : undefined;
  const busyRound = isOnline && roundOpen;
  const blocked = !canAct || needTwo || busyRound;
  // Take turns: the holder deals; whoever dealt the card in the centre may also start a round with it.
  const dealBlocked = blocked || !myTurn;
  const roundBlocked = blocked || !(myTurn || ownsCard);
  const hint = !canAct
    ? null
    : needTwo
      ? "Cards and rounds start once someone else joins."
      : busyRound
        ? "Finish or put away the current round first."
        : snap.members.length < 2
          ? "Pairs need two names."
          : null;
  const mark = (id: MechanicId) => (suggested === id ? <span className="badge-suggested">Suggested</span> : null);
  const lighter = depthOptions.find((o) => o.value === snap.depthCap - 1);

  return (
    <div className="strip">
      <div role="group" aria-label="This invitation" className="strip__group">
        {active && (
          <>
            <Button
              appearance="subtle"
              className="fui-btn--regular"
              icon={<Focus />}
              aria-pressed={focus}
              onClick={() => prefs.set((p) => ({ ...p, focus: !p.focus }))}
            >
              Stay with this
            </Button>
            {snap.center.kind === "card" && (
              <Button appearance="subtle" className="fui-btn--regular" icon={<SkipForward />} disabled={!canAct} onClick={() => void run({ type: "skip" })}>
                Skip
              </Button>
            )}
            <Button
              appearance="subtle"
              className="fui-btn--regular"
              icon={<Layers />}
              disabled={!canAct || busyRound}
              onClick={() => void run({ type: "clear" })}
            >
              Another invitation
            </Button>
          </>
        )}
        {lighter && (
          <Button
            appearance="subtle"
            className="fui-btn--regular"
            icon={<Feather />}
            disabled={!canAct}
            title={`Lower the depth to “${lighter.label}”. Nobody is told who asked.`}
            onClick={() => void run({ type: "lower-depth", to: lighter.value })}
          >
            Go lighter
          </Button>
        )}
      </div>
      <div role="group" aria-label="Play together" className="strip__group" aria-describedby={hint ? "play-hint" : undefined}>
        <Button
          appearance="subtle"
          className="fui-btn--regular"
          icon={<WandSparkles />}
          disabled={dealBlocked}
          onClick={(e) => void run({ type: "wildcard" }, e.currentTarget)}
        >
          Wildcard
        </Button>
        <Button
          appearance="subtle"
          className="fui-btn--regular"
          icon={<Shapes />}
          disabled={roundBlocked}
          onClick={() => void run({ type: "start-round", kind: "curiosity" })}
        >
          Follow your curiosity {mark("follow-your-curiosity")}
        </Button>
        <Button
          appearance="subtle"
          className="fui-btn--regular"
          icon={<Waypoints />}
          disabled={roundBlocked || snap.members.length < 2}
          onClick={() => void run({ type: "start-round", kind: "pair" })}
        >
          Unexpected connection {mark("unexpected-connection")}
        </Button>
        <Button
          appearance="subtle"
          className="fui-btn--regular"
          icon={<Brain />}
          disabled={roundBlocked}
          onClick={() => void run({ type: "start-round", kind: "mind" })}
        >
          Mind reading {mark("mind-reading")}
        </Button>
        {hint && (
          <p id="play-hint" className="t-caption1 t-muted" style={{ padding: "0 8px" }}>
            {hint}
          </p>
        )}
      </div>
      <TurnControl />
    </div>
  );
}

/**
 * Take turns: who deals next, and a way to hand the turn on. The holder can
 * pass; anyone can move it on if the holder has stepped away.
 */
function TurnControl() {
  const { snap, run, canAct, turnHolder, isOnline } = useTableApi();
  if (!isOnline || !snap.turns || snap.members.length < 2) return null;
  const mine = Boolean(turnHolder?.isMe);
  return (
    <div role="group" aria-label="Turns" className="strip__group">
      <p className="t-body1-strong" role="status" style={{ padding: "0 8px" }}>
        {mine ? "Your turn to deal" : turnHolder ? `${turnHolder.name}'s turn to deal` : "Anyone can deal next"}
      </p>
      {turnHolder && (
        <Button
          appearance="subtle"
          className="fui-btn--regular"
          icon={<Forward />}
          disabled={!canAct}
          title={mine ? "Hand the turn to the next person round the table." : `If ${turnHolder.name} has stepped away, hand the turn to the next person.`}
          onClick={() => void run({ type: "pass-turn", from: turnHolder.id })}
        >
          {mine ? "Pass my turn" : "Move the turn on"}
        </Button>
      )}
    </div>
  );
}

/** A private group check (depth 3, or ending for everyone): only counts and the outcome are shared. */
export function VoteBar() {
  const { snap, run, canAct } = useTableApi();
  const vote = snap.vote;
  if (!vote) return null;
  const depth = vote.kind === "depth";
  const target = depthOptions.find((o) => o.value === vote.target);
  const respond = (agree: boolean) => void run({ type: "respond-vote", voteId: vote.id, agree });

  return (
    <section className="panel vote-bar" aria-labelledby="vote-title" style={{ padding: "12px 16px" }}>
      <div className="grow stack gap-xs" style={{ minWidth: 240 }}>
        <h2 id="vote-title" className="t-subtitle2">
          {depth ? "A little deeper? Only if everyone wants to." : "End the table for everyone?"}
        </h2>
        <p className="t-secondary">
          {depth
            ? `Someone suggested “${target?.label ?? "going deeper"}”${vote.target === 3 ? ", which can include sensitive cards" : ""}. Answers are private and only the outcome is shared. One “not today” keeps things as they are.`
            : "Someone suggested closing the table for everyone. It closes only if everyone agrees. Anyone can leave on their own at any time."}
        </p>
        <p className="t-caption1 t-muted" role="status">
          {vote.doneCount} of {vote.rosterCount} answered
        </p>
      </div>
      <div className="row wrap gap-s">
        {vote.mine === "pending" ? (
          <>
            <Button appearance="primary" disabled={!canAct} onClick={() => respond(true)}>
              {depth ? "Yes, I'm open to it" : "End for everyone"}
            </Button>
            <Button disabled={!canAct} onClick={() => respond(false)}>
              {depth ? "Not today" : "Keep it open"}
            </Button>
          </>
        ) : (
          <p className="t-body1">{vote.mine === "answered" ? "Thanks. Your answer stays private." : "This started before you arrived."}</p>
        )}
        <Button appearance="subtle" size="small" disabled={!canAct} onClick={() => void run({ type: "cancel-vote", voteId: vote.id })}>
          Withdraw the question
        </Button>
      </div>
    </section>
  );
}
