import { useMemo, useRef, useState } from "react";
import { Copy, RefreshCw } from "lucide-react";
import { inviteUrl, readInvite } from "../transport/storage.ts";
import { toast } from "../app/stores.ts";
import { Button, Switch } from "./kit.tsx";
import { useTableApi } from "./table-context.tsx";

/** The invite link (for the person handling invites) or who to ask for it. */
export function InviteBox({ compact }: { compact?: boolean }) {
  const { snap, run, canAct } = useTableApi();
  const inputRef = useRef<HTMLInputElement>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);
  // The transport stores a new token whenever the server issues one; re-read on every change.
  const token = useMemo(() => readInvite(snap.roomId), [snap.roomId, snap.version]);
  const host = snap.members.find((m) => m.isHost);

  if (!snap.me?.isHost) {
    return (
      <p className="t-body1">
        {host ? `${host.name} handles invites for this table. Ask them for the link.` : "Ask whoever handles invites for the link."}
      </p>
    );
  }

  const url = token ? inviteUrl(token) : null;
  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast("Invite link copied. Share it in your call chat.");
    } catch {
      inputRef.current?.select();
      toast("Select the link and copy it with Ctrl+C or ⌘C.");
    }
  };
  const rotate = async () => {
    setConfirmRotate(false);
    const res = await run({ type: "rotate-invite" });
    if (res.ok) toast("New invite link ready. The old one no longer works.");
  };

  return (
    <div className="stack gap-s">
      {url ? (
        <>
          <label className="fui-field__label" htmlFor="invite-link">
            Invite link
          </label>
          <div className="row gap-s">
            <span className="fui-input grow">
              <input
                ref={inputRef}
                id="invite-link"
                className="invite-link"
                readOnly
                value={url}
                onFocus={(e) => e.currentTarget.select()}
              />
            </span>
            <Button appearance="primary" icon={<Copy />} onClick={() => void copy()}>
              Copy
            </Button>
          </div>
          <p className="fui-field__hint">
            Anyone with this link can join while the table is open. Share it only with the people in your call.
          </p>
        </>
      ) : (
        <p className="t-body1">
          This tab doesn't have the current invite link (it stays only in the tab that created it). You can create a new
          one; the old one stops working.
        </p>
      )}
      {!compact &&
        (confirmRotate ? (
          <div className="messagebar messagebar--warning" role="group" aria-label="Create a new invite link">
            <div className="grow stack gap-s">
              <p>The current link stops working for anyone who hasn't joined yet. People at the table stay.</p>
              <div className="row wrap gap-s">
                <Button appearance="primary" size="small" disabled={!canAct} onClick={() => void rotate()}>
                  Create new link
                </Button>
                <Button size="small" onClick={() => setConfirmRotate(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="row">
            <Button
              appearance="subtle"
              icon={<RefreshCw />}
              disabled={!canAct}
              onClick={() => (url ? setConfirmRotate(true) : void rotate())}
            >
              {url ? "Create a new link instead" : "Create a new invite link"}
            </Button>
          </div>
        ))}
      {compact && !url && (
        <div className="row">
          <Button size="small" className="on-ivory" disabled={!canAct} onClick={() => void rotate()}>
            Create a new invite link
          </Button>
        </div>
      )}
    </div>
  );
}

export function LockSwitch() {
  const { snap, run, canAct } = useTableApi();
  if (!snap.me?.isHost) return null;
  return (
    <div className="stack gap-xs">
      <Switch
        label="Let new people join"
        checked={!snap.locked}
        onChange={(open) => canAct && void run({ type: "set-lock", locked: !open })}
      />
      <p className="fui-field__hint">
        {snap.locked
          ? "The table is closed to new arrivals. People already here are not affected."
          : "Anyone with the link can take a free seat, up to 12 people."}
      </p>
    </div>
  );
}
