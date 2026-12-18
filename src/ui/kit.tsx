import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { initials } from "../domain/rules.ts";

// Fluent 2 controls on native elements (see style/app.css).

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

type Appearance = "primary" | "secondary" | "subtle" | "transparent";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  appearance?: Appearance;
  size?: "small" | "medium" | "large";
  icon?: ReactNode;
  /** Icon-only buttons must still have an accessible name (aria-label). */
  iconOnly?: boolean;
}

export function Button({ appearance = "secondary", size = "medium", icon, iconOnly, className, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={cx("fui-btn", `fui-btn--${appearance}`, size !== "medium" && `fui-btn--${size}`, iconOnly && "fui-btn--icon", className)}
      {...rest}
    >
      {icon && (
        <span className="fui-btn__icon" aria-hidden="true">
          {icon}
        </span>
      )}
      {children}
    </button>
  );
}

export function TextField({
  label,
  hint,
  error,
  inputRef,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string;
  error?: string | null;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const auto = useId();
  const id = input.id ?? auto;
  return (
    <div className="fui-field">
      <label className="fui-field__label" htmlFor={id}>
        {label}
      </label>
      <span className={cx("fui-input", error && "fui-input--invalid")}>
        <input
          ref={inputRef}
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={hint || error ? `${id}-hint` : undefined}
          {...input}
        />
      </span>
      {(hint || error) && (
        <p id={`${id}-hint`} className={cx("fui-field__hint", error && "fui-field__hint--error")}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

export interface ChoiceOption<T extends string | number> {
  value: T;
  label: string;
  detail?: string;
  disabled?: boolean;
}

/** Radio group rendered as selectable cards (Fluent "card" choice pattern). */
export function RadioCards<T extends string | number>({
  legend,
  name,
  value,
  options,
  onChange,
  columns = 1,
}: {
  legend: string;
  name: string;
  value: T;
  options: ChoiceOption<T>[];
  onChange: (value: T) => void;
  columns?: 1 | 2;
}) {
  return (
    <fieldset>
      <legend className="fui-legend">{legend}</legend>
      <div className={cx("radio-cards", columns === 2 && "radio-cards--two")}>
        {options.map((o) => (
          <label key={String(o.value)} className="radio-card">
            <input
              className="fui-radio"
              type="radio"
              name={name}
              value={String(o.value)}
              checked={o.value === value}
              disabled={o.disabled}
              onChange={() => onChange(o.value)}
            />
            <span className="radio-card__text">
              <span className="t-body1-strong">{o.label}</span>
              {o.detail && <span className="t-caption1 t-muted">{o.detail}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Radio group rendered as a segmented button row. */
export function Segmented<T extends string | number>({
  legend,
  name,
  value,
  options,
  onChange,
}: {
  legend: string;
  name: string;
  value: T;
  options: ChoiceOption<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset>
      <legend className="fui-legend">{legend}</legend>
      <div className="segmented">
        {options.map((o) => (
          <label key={String(o.value)}>
            <input type="radio" name={name} value={String(o.value)} checked={o.value === value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="fui-switch">
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function Checkbox({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (on: boolean) => void; hint?: string }) {
  return (
    <label className="check-row">
      <input className="fui-checkbox" type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="stack">
        <span>{label}</span>
        {hint && <span className="t-caption1 soft">{hint}</span>}
      </span>
    </label>
  );
}

const intentIcon = { info: Info, warning: AlertTriangle, error: XCircle, success: CheckCircle2 };

export function MessageBar({
  intent = "info",
  children,
  action,
}: {
  intent?: keyof typeof intentIcon;
  children: ReactNode;
  action?: ReactNode;
}) {
  const Icon = intentIcon[intent];
  return (
    <div className={cx("messagebar", intent !== "info" && `messagebar--${intent}`)}>
      <span className="messagebar__icon" aria-hidden="true">
        <Icon />
      </span>
      <div className="grow">{children}</div>
      {action}
    </div>
  );
}

/** Modal dialog on the native <dialog> element: focus trap, Esc and inert background for free. */
export function Dialog({
  open,
  title,
  onClose,
  children,
  actions,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children?: ReactNode;
  actions: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useNativeDialog(ref, open);
  return (
    <dialog
      ref={ref}
      className="fui-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {open && (
        <div className="fui-dialog__body">
          <h2 id={titleId} className="t-subtitle1">
            {title}
          </h2>
          {children}
          <div className="fui-dialog__actions">{actions}</div>
        </div>
      )}
    </dialog>
  );
}

/** Overlay drawer (end side), also a native modal <dialog>. */
export function Drawer({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useNativeDialog(ref, open);
  return (
    <dialog
      ref={ref}
      className="fui-drawer"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <>
          <div className="fui-drawer__header">
            <h2 id={titleId} className="t-subtitle1">
              {title}
            </h2>
            <Button appearance="subtle" iconOnly icon={<X />} aria-label="Close" onClick={onClose} />
          </div>
          <div className="fui-drawer__body">{children}</div>
        </>
      )}
    </dialog>
  );
}

function useNativeDialog(ref: React.RefObject<HTMLDialogElement | null>, open: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open, ref]);
}

// Fluent avatar colour pairs: light fill, dark initials (all above 4.5:1).
export const TONES = [
  { bg: "#f6d1d5", fg: "#8a0f22" },
  { bg: "#cde3ee", fg: "#004c6e" },
  { bg: "#fbe5b3", fg: "#6b4e00" },
  { bg: "#e1dcf6", fg: "#4a3a99" },
  { bg: "#c5e9e6", fg: "#00585a" },
  { bg: "#fdd9c7", fg: "#7a2f0a" },
  { bg: "#cfe8cf", fg: "#1f5a1f" },
  { bg: "#f2d2e4", fg: "#7a1955" },
  { bg: "#cfd9f3", fg: "#1b3c8f" },
  { bg: "#ead3ef", fg: "#6b1a7a" },
  { bg: "#ece4da", fg: "#5a4a3a" },
  { bg: "#dde1e5", fg: "#2f3a44" },
];

export type Presence = "online" | "reconnecting" | "away";

export function Avatar({ name, tone, size = 40, presence }: { name: string; tone: number; size?: number; presence?: Presence }) {
  const t = TONES[((tone % 12) + 12) % 12];
  return (
    <span
      className="fui-avatar"
      aria-hidden="true"
      style={{ width: size, height: size, background: t.bg, color: t.fg, fontSize: Math.round(size * 0.36) }}
    >
      {initials(name)}
      {presence && <span className={`presence presence--${presence}`} />}
    </span>
  );
}

export function Spinner({ label }: { label?: string }) {
  return label ? <span className="spinner" role="img" aria-label={label} /> : <span className="spinner" aria-hidden="true" />;
}
