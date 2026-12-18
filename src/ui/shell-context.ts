import { createContext, useContext } from "react";

/** Screen-level actions that table components can ask for. */
export interface ShellActions {
  /** Online: open the leave dialog (leave, or ask to end for everyone). */
  requestLeave: () => void;
  /** Screen-share: confirm, then close the table and forget everything. */
  closeLocal: () => void;
  /** Online: open the invite dialog. */
  openInvite: () => void;
}

const noop = () => undefined;
export const ShellContext = createContext<ShellActions>({ requestLeave: noop, closeLocal: noop, openInvite: noop });
export const useShell = () => useContext(ShellContext);
