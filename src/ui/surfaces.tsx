import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { deckById, formatLabels } from "../domain/content.ts";
import type { Card, DeckId } from "../domain/types.ts";
import { cx } from "./kit.tsx";
import { DeckBack, DeckLabel, promptSize } from "./deck-art.tsx";
import { originForSeq } from "./geometry.ts";
import { useTableApi } from "./table-context.tsx";
import type { CenterBox } from "./table-surface.tsx";

/** When the control that started an action disappears, keep keyboard focus on the new centre object. */
export function useFocusOnArrival<T extends HTMLElement>(seq: number) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, [seq]);
  return ref;
}

export function cardWidth({ w, h }: CenterBox, focus = false) {
  return Math.floor(Math.min(w, focus ? 760 : 600, h * (focus ? 2 : 1.75)));
}

/** Ivory surface used by every centre object (card, pair, mind reading, closing). */
export function IvorySurface({
  width,
  label,
  children,
  className,
  surfaceRef,
}: {
  width: number;
  label: string;
  children: ReactNode;
  className?: string;
  surfaceRef?: React.Ref<HTMLElement>;
}) {
  return (
    <article ref={surfaceRef} tabIndex={-1} aria-label={label} className={cx("ivory", className)} style={{ width }}>
      {children}
    </article>
  );
}

export function CardFace({
  card,
  width,
  children,
  surfaceRef,
}: {
  card: Card;
  width: number;
  children?: ReactNode;
  surfaceRef?: React.Ref<HTMLElement>;
}) {
  return (
    <IvorySurface surfaceRef={surfaceRef} width={width} label={`${deckById[card.deck].name} card`} className="ivory--card">
      <div className="ivory__band" aria-hidden="true">
        <DeckBack deck={card.deck} />
      </div>
      <DeckLabel deck={card.deck} />
      {card.title && <p className="t-subtitle1 t-display">{card.title}</p>}
      <p className="prompt" style={{ fontSize: promptSize(width, card.text.length), lineHeight: 1.22 }}>
        {card.text}
      </p>
      <div className="card-foot">
        <p className="t-caption1 soft">Suggested: {formatLabels[card.format]}</p>
        {children}
      </div>
    </IvorySurface>
  );
}

/** Lifts a card from where it was drawn, flips it and settles it (a quick fade under reduced motion). */
export function FlipIn({ seq, width, deck, children }: { seq: number; width: number; deck: DeckId; children: ReactNode }) {
  const { animates } = useTableApi();
  const origin = originForSeq(seq);
  const style = {
    width,
    "--fx": `${origin?.x ?? 0}px`,
    "--fy": `${origin?.y ?? 18}px`,
    "--fs": origin ? 0.4 : 0.94,
  } as CSSProperties;
  return (
    <div className="flip" style={style}>
      <div key={seq} className={cx("flip__inner", animates(seq) && "flip__inner--animate")}>
        <div className="flip__face">{children}</div>
        <div className="flip__back" aria-hidden="true">
          <DeckBack deck={deck} />
        </div>
      </div>
    </div>
  );
}

/** Gentle entrance for centre objects that are not flipped. */
export function Arrive({ seq, children }: { seq: number; children: ReactNode }) {
  const { animates } = useTableApi();
  return (
    <div key={seq} className={cx(animates(seq) && "arrive")}>
      {children}
    </div>
  );
}
