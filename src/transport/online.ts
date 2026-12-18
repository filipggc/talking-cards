import { createClient, type RealtimeChannel } from "@supabase/supabase-js";
import type { CommandResult, RoomSnapshot, TableCommand, TableTransport } from "../domain/snapshot.ts";
import { toServerCommand } from "./commands.ts";
import { forgetRoom, rememberRoom, savedRoom, storeInvite } from "./storage.ts";

// Online table on Supabase. The database is the only source of truth: every
// change goes through tc_command(), and every view is a snapshot the server
// projected for this member. Realtime only says "version N exists"; the
// browser then fetches the snapshot. Sequence (product spec §10.5):
// authenticate → redeem invite / restore membership → subscribe privately →
// fetch the snapshot → reconcile newer versions. Polling backs up Realtime.

export interface OnlineSettings {
  mode: string;
  sessionLength: number;
  playfulness: string;
  depth: number;
  /** Take turns dealing (default on). */
  turns: boolean;
}

export type Reach = "ok" | "unreachable" | "offline";
export type Connection = "connecting" | "live" | "reconnecting" | "offline";
export type ClosedReason = "left" | "ended" | "expired" | "gone" | "signed-out";

export interface OnlineStatus {
  connection: Connection;
  /** Member ids with an open connection (Presence). A connection dot, nothing more. */
  online: ReadonlySet<string>;
  closed: ClosedReason | null;
}

type RpcResult =
  | {
      ok: true;
      roomId?: string;
      inviteToken?: string;
      snapshot?: RoomSnapshot | null;
      data?: Record<string, unknown>;
      closed?: boolean;
      replayed?: boolean;
    }
  | { ok: false; code: string; snapshot?: RoomSnapshot | null };

export type Opened = { ok: true; table: OnlineTable } | { ok: false; code: string };

const LIVE_POLL_MS = 20_000;
const FALLBACK_POLL_MS = 5_000;

let config: { url: string; key: string } | null = null;
let client: ReturnType<typeof createClient> | null = null;

export function configureOnline(url: string, key: string) {
  config = { url, key };
}

function supabase(): ReturnType<typeof createClient> {
  if (!config) throw new Error("Online tables are not configured.");
  client ??= createClient(config.url, config.key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // Our URL fragment carries invites, never auth callbacks.
      detectSessionInUrl: false,
      storageKey: "tc-guest",
    },
  });
  return client;
}

// ---------------------------------------------------------------- errors

function classifyRpcError(error: { code?: string; message?: string } | null, status: number | undefined): string {
  if (!status || /failed to fetch|networkerror|load failed|fetch failed/i.test(error?.message ?? "")) return "network";
  if (error?.code === "PGRST202" || error?.code === "42883" || status === 404) return "setup_incomplete";
  if (status === 401 || error?.code === "PGRST301" || error?.code === "PGRST303") return "not_authenticated";
  if (status === 429) return "rate_limited";
  return "server_error";
}

function classifyAuthError(error: { name?: string; message?: string; status?: number; code?: string }): string {
  const message = error.message ?? "";
  if (error.name === "AuthRetryableFetchError" || error.status === 0 || /failed to fetch|networkerror|load failed/i.test(message)) {
    return "network";
  }
  if (error.code === "anonymous_provider_disabled" || /anonymous sign-?ins are disabled/i.test(message)) return "auth_disabled";
  if (error.code === "captcha_failed" || /captcha/i.test(message)) return "captcha_needed";
  if (error.status === 429 || error.code === "over_request_rate_limit") return "rate_limited";
  return "server_error";
}

const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

function isSnapshot(value: unknown): value is RoomSnapshot {
  const s = value as RoomSnapshot | null;
  return Boolean(s && s.transport === "online" && typeof s.roomId === "string" && typeof s.version === "number" && Array.isArray(s.members));
}

async function rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult> {
  if (isOffline()) return { ok: false, code: "offline" };
  let response: { data: unknown; error: { code?: string; message?: string } | null; status?: number };
  try {
    // Untyped call: the app has no generated database types, and supabase-js
    // infers an rpc signature that rejects a dynamic function name.
    const untyped = supabase() as unknown as {
      rpc(fn: string, args: Record<string, unknown>): PromiseLike<typeof response>;
    };
    response = await untyped.rpc(fn, args);
  } catch {
    return { ok: false, code: "network" };
  }
  if (response.error) return { ok: false, code: classifyRpcError(response.error, response.status) };
  const data = response.data as RpcResult | null;
  if (!data || typeof data !== "object" || typeof data.ok !== "boolean") return { ok: false, code: "server_error" };
  if (data.snapshot != null && !isSnapshot(data.snapshot)) return { ok: false, code: "server_error" };
  if (!data.ok && typeof data.code !== "string") return { ok: false, code: "server_error" };
  if (data.snapshot) {
    // A database set up before turn-taking existed sends neither field: turns off.
    data.snapshot.turns = data.snapshot.turns === true;
    data.snapshot.turnMember = typeof data.snapshot.turnMember === "string" ? data.snapshot.turnMember : null;
  }
  return data;
}

// ---------------------------------------------------------------- guest session

export async function hasGuestSession(): Promise<boolean> {
  try {
    const { data } = await supabase().auth.getSession();
    return Boolean(data.session);
  } catch {
    return false;
  }
}

/** Signs in anonymously if this browser has no guest session yet. Returns an error code or null. */
async function ensureGuest(captchaToken?: string): Promise<string | null> {
  if (isOffline()) return "offline";
  const auth = supabase().auth;
  try {
    const { data } = await auth.getSession();
    if (data.session) return null;
    const { error } = await auth.signInAnonymously(captchaToken ? { options: { captchaToken } } : undefined);
    return error ? classifyAuthError(error) : null;
  } catch {
    return "network";
  }
}

async function forgetGuest() {
  try {
    await supabase().auth.signOut({ scope: "local" });
  } catch {
    /* the local session is cleared either way */
  }
}

// ---------------------------------------------------------------- opening a table

export async function createTable(input: {
  name: string;
  tone: number;
  settings: OnlineSettings;
  captchaToken?: string;
}): Promise<Opened> {
  const problem = await ensureGuest(input.captchaToken);
  if (problem) return { ok: false, code: problem };
  const res = await rpc("tc_create_room", { p_name: input.name, p_tone: input.tone, p_settings: input.settings });
  if (!res.ok) return { ok: false, code: res.code };
  if (!res.snapshot || !res.roomId) return { ok: false, code: "server_error" };
  if (res.inviteToken) storeInvite(res.roomId, res.inviteToken);
  return { ok: true, table: new OnlineTable(res.snapshot) };
}

export async function joinTable(input: { token: string; name: string; tone: number; captchaToken?: string }): Promise<Opened> {
  const problem = await ensureGuest(input.captchaToken);
  if (problem) return { ok: false, code: problem };
  const res = await rpc("tc_join_room", { p_token: input.token, p_name: input.name, p_tone: input.tone });
  if (!res.ok) return { ok: false, code: res.code };
  if (!res.snapshot) return { ok: false, code: "server_error" };
  return { ok: true, table: new OnlineTable(res.snapshot) };
}

/**
 * Before showing the join form: if this browser is already seated at the
 * invite's table (another tab, a refresh), go straight back to the seat.
 * Only runs with an existing guest session; never signs anyone in.
 */
export async function probeInvite(token: string): Promise<Opened | { ok: false; code: "needs_name" }> {
  if (!(await hasGuestSession())) return { ok: false, code: "needs_name" };
  const res = await rpc("tc_join_room", { p_token: token, p_name: "", p_tone: null });
  if (res.ok && res.snapshot) return { ok: true, table: new OnlineTable(res.snapshot) };
  if (!res.ok && res.code === "name_invalid") return { ok: false, code: "needs_name" };
  return { ok: false, code: res.ok ? "server_error" : res.code };
}

/** After a refresh: back to the same seat if the same guest session persists. */
export async function resumeTable(): Promise<Opened | { ok: false; code: "none" }> {
  const saved = savedRoom();
  if (!saved) return { ok: false, code: "none" };
  if (!(await hasGuestSession())) {
    forgetRoom(saved.roomId);
    return { ok: false, code: "none" };
  }
  const res = await rpc("tc_get_snapshot", { p_room_id: saved.roomId });
  if (!res.ok) {
    if (res.code === "not_member" || res.code === "not_authenticated") forgetRoom(saved.roomId);
    return { ok: false, code: res.code };
  }
  if (!res.snapshot) return { ok: false, code: "server_error" };
  return { ok: true, table: new OnlineTable(res.snapshot) };
}

// ---------------------------------------------------------------- the table

export class OnlineTable implements TableTransport {
  readonly kind = "online" as const;
  private snapshot: RoomSnapshot;
  private status: OnlineStatus;
  private listeners = new Set<() => void>();
  private channel: RealtimeChannel | null = null;
  private topic: string | null = null;
  private subscribed = false;
  private reach: Reach = "ok";
  private refreshing: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private started = false;
  private detach: (() => void)[] = [];

  constructor(initial: RoomSnapshot) {
    this.snapshot = initial;
    this.status = { connection: "connecting", online: new Set(), closed: null };
    rememberRoom(initial);
  }

  getSnapshot = (): RoomSnapshot => this.snapshot;
  getStatus = (): OnlineStatus => this.status;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Begins listening. Safe to call more than once. */
  start() {
    if (this.started || this.stopped) return;
    this.started = true;
    const onOnline = () => {
      this.reach = "unreachable";
      this.update();
      void this.refresh();
    };
    const onOffline = () => {
      this.reach = "offline";
      this.update();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void this.refresh();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);
    this.detach.push(
      () => window.removeEventListener("online", onOnline),
      () => window.removeEventListener("offline", onOffline),
      () => document.removeEventListener("visibilitychange", onVisible),
    );
    if (isOffline()) this.reach = "offline";
    this.update();
    void this.connect(this.snapshot.channel);
    this.poll();
  }

  async dispatch(command: TableCommand): Promise<CommandResult> {
    if (this.stopped) return { ok: false, code: "not_member" };
    const server = toServerCommand(command);
    if (!server) return { ok: false, code: "not_available" };
    return this.send(server.name, server.args, server.versioned);
  }

  /** Leave this table. Other people stay; the last person out closes it. */
  async leaveTable(): Promise<CommandResult> {
    const result = this.stopped ? ({ ok: true } as CommandResult) : await this.send("leave", {}, false);
    this.close("left");
    // Clear this browser's guest key too: nothing of the table stays behind here.
    await forgetGuest();
    return result;
  }

  async leave(): Promise<void> {
    await this.leaveTable();
  }

  /** Stop listening without leaving (e.g. the page is going away). */
  stop() {
    this.teardown();
  }

  /** Fetch the latest snapshot now. Concurrent calls share one request and re-run once. */
  refresh(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.again = false;
        const res = await rpc("tc_get_snapshot", { p_room_id: this.snapshot.roomId });
        if (this.stopped) return;
        if (res.ok && res.snapshot) this.accept(res.snapshot);
        else if (!res.ok) this.fail(res.code);
      } while (this.again && !this.stopped);
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  // -------------------------------------------------------------- internals

  private async send(name: string, args: Record<string, unknown>, versioned: boolean): Promise<CommandResult> {
    if (isOffline()) {
      this.reach = "offline";
      this.update();
      return { ok: false, code: "offline" };
    }
    const payload = {
      p_room_id: this.snapshot.roomId,
      p_command: name,
      p_args: args,
      // The same id on a retry: the server applies a command at most once.
      p_command_id: crypto.randomUUID(),
      p_expected_version: versioned ? this.snapshot.version : null,
    };
    let res = await rpc("tc_command", payload);
    if (!res.ok && res.code === "network") {
      await new Promise((r) => setTimeout(r, 800));
      res = await rpc("tc_command", payload);
    }
    if (res.ok) {
      this.reach = "ok";
      if (res.data && typeof res.data.inviteToken === "string") storeInvite(this.snapshot.roomId, res.data.inviteToken);
      if (res.closed) {
        if (name !== "leave") this.close("ended");
        return { ok: true, data: { closed: true } };
      }
      if (res.snapshot) this.accept(res.snapshot);
      else this.update();
      return { ok: true, data: res.data };
    }
    if (res.snapshot) this.accept(res.snapshot);
    this.fail(res.code);
    return { ok: false, code: res.code };
  }

  private accept(next: RoomSnapshot) {
    this.reach = "ok";
    if (next.roomId !== this.snapshot.roomId || next.version < this.snapshot.version) {
      this.update();
      return; // stale or foreign: ignore
    }
    const changed = next.version !== this.snapshot.version || next.channel !== this.snapshot.channel;
    if (changed) {
      this.snapshot = next;
      rememberRoom(next);
    }
    if (next.channel !== this.topic) void this.connect(next.channel);
    if (changed) this.emit();
    this.update();
  }

  private fail(code: string) {
    if (code === "not_member") {
      const s = this.snapshot;
      const expired = s.expiresAt !== null && Date.parse(s.expiresAt) <= Date.now() + 5000;
      this.close(expired ? "expired" : s.vote?.kind === "end" ? "ended" : "gone");
    } else if (code === "not_authenticated") {
      this.close("signed-out");
    } else if (code === "offline") {
      this.reach = "offline";
      this.update();
    } else if (code === "network" || code === "server_error" || code === "setup_incomplete") {
      this.reach = "unreachable";
      this.update();
    }
  }

  private async connect(topic: string | null) {
    if (this.stopped || !topic || topic === this.topic) return;
    const sb = supabase();
    if (this.channel) {
      const old = this.channel;
      this.channel = null;
      void sb.removeChannel(old);
    }
    this.topic = topic;
    this.subscribed = false;
    this.update();
    try {
      // Private channels authorize with the guest's current access token.
      await sb.realtime.setAuth();
    } catch {
      /* polling keeps the view current until Realtime accepts us */
    }
    if (this.stopped || this.topic !== topic) return;
    const channel = sb.channel(topic, {
      config: { private: true, presence: { key: this.snapshot.me?.memberId ?? "" } },
    });
    this.channel = channel;
    channel
      .on("broadcast", { event: "changed" }, (message) => {
        const version = Number((message.payload as { version?: unknown } | undefined)?.version);
        // Only a hint: the snapshot is fetched from the database.
        if (Number.isFinite(version) && version > this.snapshot.version) void this.refresh();
      })
      .on("presence", { event: "sync" }, () => {
        if (this.channel !== channel) return;
        const known = new Set(this.snapshot.members.map((m) => m.id));
        const online = new Set(Object.keys(channel.presenceState()).filter((id) => known.has(id)));
        this.status = { ...this.status, online };
        this.emit();
      })
      .subscribe((state: string) => {
        if (this.channel !== channel || this.stopped) return;
        const s = String(state);
        if (s === "SUBSCRIBED") {
          this.subscribed = true;
          void channel.track({ here: true }).catch(() => undefined);
          // Anything committed while we were joining is picked up here.
          void this.refresh();
        } else {
          this.subscribed = false;
          // CHANNEL_ERROR also covers "not allowed any more": the snapshot says why.
          if (s === "CHANNEL_ERROR" || s === "TIMED_OUT") void this.refresh();
        }
        this.update();
      });
  }

  private poll() {
    clearTimeout(this.timer);
    if (this.stopped) return;
    const live = this.subscribed && this.reach === "ok";
    this.timer = setTimeout(async () => {
      // A hidden tab with a live channel waits; it refreshes when shown again.
      if (!(live && document.visibilityState === "hidden")) await this.refresh();
      this.poll();
    }, live ? LIVE_POLL_MS : FALLBACK_POLL_MS);
  }

  private update() {
    const connection: Connection =
      this.reach === "offline" || isOffline()
        ? "offline"
        : this.reach === "unreachable"
          ? "reconnecting"
          : this.subscribed
            ? "live"
            : "connecting";
    if (connection !== this.status.connection) {
      this.status = { ...this.status, connection };
      this.emit();
    }
  }

  private close(reason: ClosedReason) {
    if (this.stopped) return;
    forgetRoom(this.snapshot.roomId);
    this.teardown();
    this.status = { ...this.status, closed: reason, online: new Set() };
    this.emit();
  }

  private teardown() {
    this.stopped = true;
    clearTimeout(this.timer);
    for (const off of this.detach.splice(0)) off();
    if (this.channel) {
      const ch = this.channel;
      this.channel = null;
      void client?.removeChannel(ch);
    }
  }

  private emit() {
    for (const l of this.listeners) l();
  }
}
