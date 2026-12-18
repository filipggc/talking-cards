import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Layers } from "lucide-react";
import { seatAngle } from "../domain/rules.ts";
import type { MemberView } from "../domain/snapshot.ts";
import { Avatar, cx, type Presence } from "./kit.tsx";
import { registerTableCenter } from "./geometry.ts";

export interface CenterBox {
  w: number;
  h: number;
  compact: boolean;
}

const presenceText: Record<Presence, string> = {
  online: "connected",
  reconnecting: "reconnecting",
  away: "not connected right now",
};

function seatLabel(m: MemberView, presence?: Presence, paired?: boolean, turn?: boolean) {
  return [
    m.name + (m.isMe ? " (you)" : ""),
    turn ? "deals next" : null,
    m.isHost ? "handles invites" : null,
    presence ? presenceText[presence] : null,
    paired ? "in the pair" : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * The shared table: a felt ellipse with people seated on its rim and the
 * centre handed to `children`. Below 640px it becomes a seat strip above a
 * rounded felt, with the same behaviour.
 */
export function TableSurface({
  members,
  pair,
  presenceOf,
  turn = null,
  label = "Around the table",
  children,
}: {
  members: MemberView[];
  pair?: [string, string] | null;
  /** Member who deals next (online "take turns"). */
  turn?: string | null;
  presenceOf?: (m: MemberView) => Presence | undefined;
  label?: string;
  children: (box: CenterBox) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { w, h } = size;
  const compact = w > 0 && w < 640;
  const paired = new Set(pair ?? []);

  if (compact) {
    const stripH = members.length ? 64 : 0;
    const box = { w: w - 32, h: Math.max(0, h - stripH - 32), compact: true };
    return (
      <div ref={ref} className="table-root table-root--compact">
        {members.length > 0 && (
          <ul aria-label={label} className="seat-strip">
            {members.map((m) => {
              const presence = presenceOf?.(m);
              return (
                <li key={m.id} className={cx("seat-strip__seat", m.isMe && "seat--me", paired.has(m.id) && "seat--paired", turn === m.id && "seat--turn")}>
                  <Avatar name={m.name} tone={m.tone} size={32} presence={presence} />
                  {turn === m.id && <TurnBadge />}
                  <span className={cx("name-pill", m.isMe && "name-pill--me")} aria-hidden="true">
                    {m.name}
                  </span>
                  <span className="sr-only">{seatLabel(m, presence, paired.has(m.id), turn === m.id)}</span>
                </li>
              );
            })}
          </ul>
        )}
        <div className="felt felt--compact felt-scope">
          <div ref={registerTableCenter} className="table-center table-center--compact">
            {box.w > 0 && children(box)}
          </div>
        </div>
      </div>
    );
  }

  const padX = 56;
  const padTop = 40;
  const padBottom = 48;
  // Keep the felt a table-like ellipse (1.3–2.1× wider than tall) and centre it.
  const availRy = Math.max(0, (h - padTop - padBottom) / 2);
  const ry = Math.min(availRy, Math.max(0, (w - padX * 2) / 2) / 1.3);
  const rx = Math.min(Math.max(0, (w - padX * 2) / 2), ry * 2.1);
  const cx0 = w / 2;
  const cy0 = padTop + availRy;
  const box = { w: rx * 2 * 0.76, h: ry * 2 * 0.76, compact: false };
  const pos = (seat: number) => ({ x: cx0 + rx * Math.cos(seatAngle(seat)), y: cy0 + ry * Math.sin(seatAngle(seat)) });
  const pairMembers = pair ? pair.map((id) => members.find((m) => m.id === id)) : [];
  const [pa, pb] =
    pairMembers.length === 2 && pairMembers[0] && pairMembers[1] ? [pos(pairMembers[0].seat), pos(pairMembers[1].seat)] : [];

  return (
    <div ref={ref} className="table-root">
      {w > 0 && (
        <>
          <div className="felt felt--oval felt-scope" style={{ left: cx0 - rx, top: cy0 - ry, width: rx * 2, height: ry * 2 }} />
          {pa && pb && (
            <svg aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
              <path
                key={pair?.join("-")}
                className="pair-line"
                pathLength={1}
                d={`M${pa.x} ${pa.y} Q${cx0} ${cy0} ${pb.x} ${pb.y}`}
              />
            </svg>
          )}
          <div
            ref={registerTableCenter}
            className="table-center felt-scope"
            style={{ left: cx0 - box.w / 2, top: cy0 - box.h / 2, width: box.w, height: box.h }}
          >
            {children(box)}
          </div>
          <ul aria-label={label} className="seats">
            {members.map((m) => {
              const { x, y } = pos(m.seat);
              const above = Math.sin(seatAngle(m.seat)) < -0.3;
              const presence = presenceOf?.(m);
              return (
                <li
                  key={m.id}
                  className={cx("seat", m.isMe && "seat--me", paired.has(m.id) && "seat--paired", turn === m.id && "seat--turn")}
                  style={{ left: x - 20, top: y - 20 }}
                >
                  <span className="sr-only">{seatLabel(m, presence, paired.has(m.id), turn === m.id)}</span>
                  <Avatar name={m.name} tone={m.tone} presence={presence} />
                  {turn === m.id && <TurnBadge />}
                  <span
                    aria-hidden="true"
                    className={cx("name-pill", above ? "name-pill--above" : "name-pill--below", m.isMe && "name-pill--me")}
                  >
                    {m.name}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/** A small card-stack badge on the avatar of whoever deals next. */
function TurnBadge() {
  return (
    <span className="turn-badge" aria-hidden="true" title="Deals next">
      <Layers size={12} strokeWidth={2.25} />
    </span>
  );
}
