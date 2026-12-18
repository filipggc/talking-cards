import { useEffect, useRef, useState, type FormEvent } from "react";
import { UserPlus, X } from "lucide-react";
import { depthOptions, playfulnessOptions } from "../domain/content.ts";
import { MAX_PEOPLE, initials } from "../domain/rules.ts";
import type { Level, Mode, Playfulness, SessionLength } from "../domain/types.ts";
import { messageFor } from "../app/messages.ts";
import { Button, RadioCards, Segmented, TONES } from "./kit.tsx";
import { useTableApi } from "./table-context.tsx";

// Controlled fields shared by the setup screens and the settings drawer.

export function ModeField({ value, onChange, name }: { value: Mode; onChange: (m: Mode) => void; name: string }) {
  return (
    <RadioCards
      legend="How it unfolds"
      name={name}
      columns={2}
      value={value}
      onChange={onChange}
      options={[
        { value: "free-play", label: "Free Play", detail: "Any deck, any order" },
        { value: "journey", label: "The Journey", detail: "Arrival to closing, at your own pace" },
      ]}
    />
  );
}

/** Online: who deals the next card. */
export function TurnsField({ value, onChange, name }: { value: boolean; onChange: (on: boolean) => void; name: string }) {
  return (
    <RadioCards
      legend="Who deals"
      name={name}
      columns={2}
      value={value ? "turns" : "anyone"}
      onChange={(v) => onChange(v === "turns")}
      options={[
        { value: "turns", label: "Take turns", detail: "One person deals, then it passes round the table" },
        { value: "anyone", label: "Anyone, any time", detail: "Whoever's ready picks the next card" },
      ]}
    />
  );
}

export function LengthField({ value, onChange, name }: { value: SessionLength; onChange: (v: SessionLength) => void; name: string }) {
  return (
    <Segmented
      legend="About how long?"
      name={name}
      value={value}
      onChange={onChange}
      options={[15, 30, 60].map((m) => ({ value: m as SessionLength, label: `${m} min` }))}
    />
  );
}

export function PlayfulnessField({ value, onChange, name }: { value: Playfulness; onChange: (v: Playfulness) => void; name: string }) {
  return <Segmented legend="Playfulness" name={name} value={value} onChange={onChange} options={playfulnessOptions} />;
}

export function DepthField({
  value,
  onChange,
  name,
  max = 3,
}: {
  value: Level;
  onChange: (v: Level) => void;
  name: string;
  max?: Level;
}) {
  return (
    <RadioCards
      legend="Depth"
      name={name}
      value={value}
      onChange={onChange}
      options={depthOptions.filter((o) => o.value <= max)}
    />
  );
}

/** Screen-share: sensitive cards need a spoken yes from everyone first. */
export function SpokenDepthField({ value, onChange, name }: { value: Level; onChange: (v: Level) => void; name: string }) {
  const [asking, setAsking] = useState(false);
  const askRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (asking) askRef.current?.focus();
  }, [asking]);

  return (
    <div className="stack gap-s">
      <DepthField
        value={value}
        name={name}
        onChange={(level) => {
          if (level === 3 && value !== 3) return setAsking(true);
          setAsking(false);
          onChange(level);
        }}
      />
      {asking && (
        <div className="messagebar" role="group" aria-labelledby={`${name}-ask`}>
          <div className="stack gap-m grow">
            <p id={`${name}-ask`} ref={askRef} tabIndex={-1} style={{ outline: "none" }}>
              <strong>A little deeper? Only if everyone wants to.</strong> Ask the group out loud. Sensitive cards stay off
              unless everyone says yes, and anyone can lower it again without a reason.
            </p>
            <div className="row wrap gap-s">
              <Button
                appearance="primary"
                size="small"
                onClick={() => {
                  setAsking(false);
                  onChange(3);
                }}
              >
                Everyone said yes
              </Button>
              <Button size="small" onClick={() => setAsking(false)}>
                Not now
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ToneField({ value, onChange, name, preview }: { value: number; onChange: (t: number) => void; name: string; preview: string }) {
  return (
    <fieldset>
      <legend className="fui-legend">Your colour</legend>
      <div className="swatches">
        {TONES.map((t, i) => (
          <label key={i} className="swatch">
            <input type="radio" name={name} checked={value === i} onChange={() => onChange(i)} aria-label={`Colour ${i + 1}`} />
            <span style={{ background: t.bg, color: t.fg }} aria-hidden="true">
              {initials(preview || "?")}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Screen-share: names typed by whoever shares their screen. They never leave this browser tab. */
export function PeopleEditor({ idPrefix }: { idPrefix: string }) {
  const { snap, run } = useTableApi();
  const people = snap.members;
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const full = people.length >= MAX_PEOPLE;

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    (target === "input" ? inputRef.current : document.getElementById(target))?.focus();
  }, [people]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || full) return;
    const res = await run({ type: "add-person", name }, undefined, { quiet: true });
    if (!res.ok) return setError(messageFor(res.code));
    setName("");
    setError(null);
    inputRef.current?.focus();
  };

  const remove = (index: number) => {
    const survivors = people.filter((_, i) => i !== index);
    const next = survivors[index] ?? survivors[index - 1];
    pendingFocus.current = next ? `${idPrefix}-rm-${next.id}` : "input";
    void run({ type: "remove-person", memberId: people[index].id });
  };

  return (
    <section aria-labelledby={`${idPrefix}-people`} className="stack gap-s">
      <h2 id={`${idPrefix}-people`} className="section-title">
        Who's here?
      </h2>
      <form onSubmit={(e) => void submit(e)} className="fui-field">
        <label className="fui-field__label" htmlFor={`${idPrefix}-name`}>
          Name or nickname
        </label>
        <div className="row gap-s">
          <span className={error ? "fui-input fui-input--invalid grow" : "fui-input grow"}>
            <input
              ref={inputRef}
              id={`${idPrefix}-name`}
              value={name}
              maxLength={24}
              autoComplete="off"
              disabled={full}
              aria-invalid={error ? true : undefined}
              aria-describedby={`${idPrefix}-people-hint`}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
            />
          </span>
          <Button type="submit" icon={<UserPlus />} disabled={!name.trim() || full}>
            Add
          </Button>
        </div>
        <p id={`${idPrefix}-people-hint`} className={error ? "fui-field__hint fui-field__hint--error" : "fui-field__hint"}>
          {error ?? (full ? "The table is full: 12 seats." : "Up to 12. Names stay on this screen only.")}
        </p>
      </form>
      {people.length > 0 && (
        <ul aria-label="At the table" className="chip-list" style={{ listStyle: "none" }}>
          {people.map((p, i) => (
            <li key={p.id} className="chip">
              <span
                aria-hidden="true"
                className="fui-avatar"
                style={{ width: 24, height: 24, fontSize: 10, background: TONES[p.tone % 12].bg, color: TONES[p.tone % 12].fg }}
              >
                {initials(p.name)}
              </span>
              <span className="chip__name">{p.name}</span>
              <Button
                id={`${idPrefix}-rm-${p.id}`}
                appearance="subtle"
                size="small"
                iconOnly
                icon={<X />}
                aria-label={`Remove ${p.name}`}
                onClick={() => remove(i)}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
