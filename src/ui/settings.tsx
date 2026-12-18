import { useState } from "react";
import { DoorOpen, KeyRound, UserX } from "lucide-react";
import { depthOptions } from "../domain/content.ts";
import type { MemberView } from "../domain/snapshot.ts";
import type { Level } from "../domain/types.ts";
import { prefs, usePrefs } from "../app/stores.ts";
import { unlockAudio } from "../audio/sound.ts";
import { Avatar, Button, Dialog, Drawer, Switch } from "./kit.tsx";
import { LengthField, ModeField, PeopleEditor, PlayfulnessField, SpokenDepthField, TurnsField } from "./fields.tsx";
import { InviteBox, LockSwitch } from "./invite.tsx";
import { useTableApi } from "./table-context.tsx";
import { useShell } from "./shell-context.ts";

export function SettingsDrawer() {
  const p = usePrefs();
  const { snap, run, isOnline } = useTableApi();
  const { requestLeave } = useShell();
  const close = () => prefs.set((x) => ({ ...x, settingsOpen: false }));

  return (
    <Drawer open={p.settingsOpen} title="Table settings" onClose={close}>
      {isOnline ? <Roster /> : <PeopleEditor idPrefix="settings" />}
      <div className="narrow-only">
        <ModeField name="settings-mode" value={snap.mode} onChange={(mode) => void run({ type: "set-mode", mode })} />
      </div>
      {isOnline ? (
        <OnlineDepth />
      ) : (
        <SpokenDepthField
          name="settings-depth"
          value={snap.depthCap}
          onChange={(to) => void run(to > snap.depthCap ? { type: "raise-depth", to } : { type: "lower-depth", to })}
        />
      )}
      <PlayfulnessField
        name="settings-play"
        value={snap.playfulness}
        onChange={(v) => void run({ type: "set-playfulness", playfulness: v })}
      />
      {isOnline && (
        <TurnsField name="settings-turns" value={snap.turns} onChange={(on) => void run({ type: "set-turns", on })} />
      )}
      {snap.mode === "journey" && (
        <LengthField name="settings-length" value={snap.sessionLength} onChange={(v) => void run({ type: "set-length", length: v })} />
      )}
      {isOnline && snap.me?.isHost && (
        <section className="stack gap-m" aria-labelledby="settings-invites">
          <h2 id="settings-invites" className="section-title">
            Invites
          </h2>
          <InviteBox />
          <LockSwitch />
        </section>
      )}
      <hr className="divider" />
      <section className="stack gap-m" aria-labelledby="settings-device">
        <h2 id="settings-device" className="section-title">
          On this device
        </h2>
        <Switch
          label="Sound effects"
          checked={p.sound}
          onChange={(on) => {
            if (on) unlockAudio();
            prefs.set((x) => ({ ...x, sound: on }));
          }}
        />
        <Switch label="Reduce motion" checked={p.reduceMotion} onChange={(on) => prefs.set((x) => ({ ...x, reduceMotion: on }))} />
      </section>
      {isOnline && (
        <>
          <hr className="divider" />
          <div className="stack gap-s">
            <Button
              icon={<DoorOpen />}
              onClick={() => {
                close();
                requestLeave();
              }}
            >
              Leave the table…
            </Button>
            <p className="fui-field__hint">Leave whenever you like. The others keep playing.</p>
          </div>
        </>
      )}
    </Drawer>
  );
}

/** Online depth: anyone can lower it at once; going deeper asks everyone privately. */
function OnlineDepth() {
  const { snap, run, canAct, needTwo } = useTableApi();
  const current = depthOptions.find((o) => o.value === snap.depthCap);
  const deeper = depthOptions.find((o) => o.value === snap.depthCap + 1);
  const lower = depthOptions.filter((o) => o.value < snap.depthCap);
  return (
    <section className="stack gap-m" aria-labelledby="settings-depth">
      <h2 id="settings-depth" className="section-title">
        Depth
      </h2>
      <div className="radio-card" style={{ cursor: "default" }}>
        <span className="radio-card__text">
          <span className="t-body1-strong">{current?.label}</span>
          <span className="t-caption1 t-muted">{current?.detail}</span>
        </span>
      </div>
      {lower.length > 0 && (
        <div className="stack gap-xs">
          <div className="row wrap gap-s">
            {lower.map((o) => (
              <Button key={o.value} size="small" disabled={!canAct} onClick={() => void run({ type: "lower-depth", to: o.value as Level })}>
                Go to “{o.label}”
              </Button>
            ))}
          </div>
          <p className="fui-field__hint">Takes effect for everyone straight away. Nobody is told who asked.</p>
        </div>
      )}
      {deeper && (
        <div className="stack gap-xs">
          <div className="row">
            <Button
              size="small"
              disabled={!canAct || needTwo || Boolean(snap.vote)}
              onClick={() => void run({ type: "raise-depth", to: deeper.value as Level })}
            >
              Ask everyone about “{deeper.label}”
            </Button>
          </div>
          <p className="fui-field__hint">
            A little deeper? Only if everyone wants to. Everyone is asked privately and only the outcome is shared. Someone new
            arriving resets it.
          </p>
        </div>
      )}
    </section>
  );
}

/** Who is at the table; the person handling invites can also hand that over or remove someone. */
function Roster() {
  const { snap, run, canAct, presenceOf } = useTableApi();
  const [removing, setRemoving] = useState<MemberView | null>(null);
  const iAmHost = Boolean(snap.me?.isHost);

  return (
    <section className="stack gap-s" aria-labelledby="settings-people">
      <h2 id="settings-people" className="section-title">
        At the table ({snap.members.length} of 12)
      </h2>
      <ul className="stack gap-s" style={{ listStyle: "none" }}>
        {snap.members.map((m) => {
          const presence = presenceOf(m);
          return (
            <li key={m.id} className="row gap-s">
              <Avatar name={m.name} tone={m.tone} size={32} presence={presence} />
              <span className="grow stack">
                <span className="t-body1-strong" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                  {m.name}
                  {m.isMe && <span className="t-muted"> (you)</span>}
                </span>
                <span className="t-caption1 t-muted">
                  {[m.isHost ? "Handles invites" : null, presence === "away" ? "Not connected right now" : null]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              {iAmHost && !m.isMe && (
                <>
                  <Button
                    appearance="subtle"
                    iconOnly
                    icon={<KeyRound />}
                    aria-label={`Hand invites over to ${m.name}`}
                    title={`Hand invites over to ${m.name}`}
                    disabled={!canAct}
                    onClick={() => void run({ type: "transfer-host", memberId: m.id })}
                  />
                  <Button
                    appearance="subtle"
                    iconOnly
                    icon={<UserX />}
                    aria-label={`Remove ${m.name} from the table`}
                    title={`Remove ${m.name} from the table`}
                    disabled={!canAct}
                    onClick={() => setRemoving(m)}
                  />
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="fui-field__hint">
        Handling invites is logistics only: it gives no access to anyone's private answers. It passes on automatically if
        that person leaves.
      </p>
      <Dialog
        open={removing !== null}
        title={`Remove ${removing?.name ?? "this person"}?`}
        onClose={() => setRemoving(null)}
        actions={
          <>
            <Button
              appearance="primary"
              onClick={() => {
                const m = removing;
                setRemoving(null);
                if (m) void run({ type: "remove-member", memberId: m.id });
              }}
            >
              Remove
            </Button>
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
          </>
        }
      >
        <p>
          Use this only if someone shouldn't be here. They leave the table and can't rejoin it. A new invite link is
          created, and the old one stops working.
        </p>
      </Dialog>
    </section>
  );
}
