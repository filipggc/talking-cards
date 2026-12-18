// Online screens against a SCRIPTED TEST DOUBLE of the backend.
//   npm run e2e:ui      (builds with --mode uitest, then runs this file)
//
// What this proves: the online screens render each server state correctly,
// the browser sends the right commands with the right arguments, and offline,
// conflict, closed and refresh paths behave honestly.
// What this does NOT prove: anything about the database, Realtime, security
// rules or real multiplayer. Those are covered by tc_private.self_test() and
// tests/e2e/online.e2e.mjs against a real Supabase project (docs/TESTING.md).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allDeckStatus } from "../../src/domain/rules.ts";
import { launch, noHorizontalScroll, reporter, serveStatic } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const shots = path.join(root, "test-results", "online-ui");
fs.mkdirSync(shots, { recursive: true });
const t = reporter("Online screens with a scripted backend double (UI only, not multiplayer)");
const errors = [];

const ROOM = "6f1c2a4e-1b7d-4c3e-9a8b-0c1d2e3f4a5b";
const ME = "a0000000-0000-4000-8000-000000000001";
const BO = "a0000000-0000-4000-8000-000000000002";
const CY = "a0000000-0000-4000-8000-000000000003";
const TOKEN = "Q2FyZHNPblRoZVRhYmxlX3Rlc3RfdG9rZW5fMDAwMDA"; // 43 URL-safe characters, fake
const members = {
  me: { id: ME, name: "Filip", tone: 3, seat: 0, isHost: true, isMe: true },
  bo: { id: BO, name: "Bo", tone: 1, seat: 6, isHost: false, isMe: false },
  cy: { id: CY, name: "Cy", tone: 6, seat: 3, isHost: false, isMe: false },
};

let version = 1;
function snap(o = {}) {
  const { used = [], ...rest } = o;
  const depthCap = rest.depthCap ?? 2;
  const playfulness = rest.playfulness ?? "mixed";
  version += 1;
  return {
    transport: "online",
    roomId: ROOM,
    version,
    seq: 1,
    mode: "free-play",
    stage: "arrival",
    sessionLength: 30,
    playfulness,
    depthCap,
    locked: false,
    expiresAt: new Date(Date.now() + 4 * 3600e3).toISOString(),
    channel: `tc:${ROOM}:0`,
    members: [members.me, members.bo, members.cy],
    me: { memberId: ME, isHost: true },
    center: { kind: "idle" },
    round: null,
    vote: null,
    decks: allDeckStatus({ depthCap, playfulness }, new Set(used)),
    notice: null,
    ...rest,
  };
}

// Installed before any page script runs: a scripted backend behind the same
// client surface the app uses. State survives reloads via sessionStorage.
function installFake() {
  const KEY = "fake-backend";
  const saved = JSON.parse(sessionStorage.getItem(KEY) || "null");
  const fake = {
    calls: saved?.calls ?? [],
    snapshot: saved?.snapshot ?? null,
    token: saved?.token ?? null,
    queue: [],
    channels: [],
    presence: {},
    failRpc: false,
    session: JSON.parse(localStorage.getItem("tc-guest") || "null"),
    save() {
      sessionStorage.setItem(KEY, JSON.stringify({ calls: this.calls, snapshot: this.snapshot, token: this.token }));
    },
    broadcast() {
      for (const ch of this.channels) ch.handlers.broadcast?.({ type: "broadcast", event: "changed", payload: { version: this.snapshot?.version ?? 0 } });
    },
    setPresence(ids) {
      this.presence = Object.fromEntries(ids.map((id) => [id, [{ presence_ref: id }]]));
      for (const ch of this.channels) ch.handlers.presence?.();
    },
    createClient: () => client,
  };
  const reply = (data) => ({ data, error: null, count: null, status: 200, statusText: "OK" });
  const client = {
    auth: {
      getSession: async () => ({ data: { session: fake.session }, error: null }),
      signInAnonymously: async () => {
        fake.session = { access_token: "fake", refresh_token: "fake", user: { id: "guest", is_anonymous: true } };
        localStorage.setItem("tc-guest", JSON.stringify(fake.session));
        return { data: { session: fake.session, user: fake.session.user }, error: null };
      },
      signOut: async () => {
        fake.session = null;
        localStorage.removeItem("tc-guest");
        return { error: null };
      },
    },
    realtime: { setAuth: async () => {} },
    rpc: async (fn, args) => {
      if (fake.failRpc) {
        fake.calls.push({ fn, args, failed: true });
        return { data: null, error: { message: "TypeError: Failed to fetch", details: "", hint: "", code: "" }, count: null, status: 0, statusText: "" };
      }
      fake.calls.push({ fn, args });
      let data;
      if (fn === "tc_create_room") data = { ok: true, roomId: fake.snapshot.roomId, inviteToken: fake.token, snapshot: fake.snapshot };
      else if (fn === "tc_join_room") data = args.p_name === "" ? { ok: false, code: "name_invalid" } : { ok: true, roomId: fake.snapshot.roomId, snapshot: fake.snapshot };
      else if (fn === "tc_get_snapshot") data = fake.snapshot ? { ok: true, snapshot: fake.snapshot } : { ok: false, code: "not_member" };
      else if (fake.queue.length) {
        data = fake.queue.shift();
        if (data.snapshot) fake.snapshot = data.snapshot;
      } else data = { ok: true, snapshot: fake.snapshot };
      fake.save();
      return reply(data);
    },
    channel: (name) => {
      const ch = {
        name,
        handlers: {},
        on(type, _filter, cb) {
          ch.handlers[type] = cb;
          return ch;
        },
        subscribe(cb) {
          setTimeout(() => cb("SUBSCRIBED"), 10);
          return ch;
        },
        track: async () => "ok",
        presenceState: () => fake.presence,
      };
      fake.channels.push(ch);
      return ch;
    },
    removeChannel: async (ch) => {
      fake.channels = fake.channels.filter((c) => c !== ch);
      return "ok";
    },
  };
  window.__tcFake = fake;
}

const { server, origin, base } = await serveStatic(path.join(root, "dist-uitest"));
const browser = await launch();

async function newPage(scheme = "light", viewport = { width: 1280, height: 800 }) {
  const context = await browser.newContext({ viewport, colorScheme: scheme });
  await context.addInitScript(installFake);
  const page = await context.newPage();
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text().slice(0, 200)}`));
  page.on("pageerror", (e) => errors.push(`pageerror: ${String(e).slice(0, 200)}`));
  return { context, page };
}

/** The server changes state (someone else acted) and tells everyone. */
const serverSet = (page, s) =>
  page.evaluate((next) => {
    window.__tcFake.snapshot = next;
    window.__tcFake.save();
    window.__tcFake.broadcast();
  }, s);
/** The next command gets this reply. */
const replyNext = (page, result) => page.evaluate((r) => window.__tcFake.queue.push(r), result);
const lastCall = (page, fn = "tc_command") =>
  page.evaluate((name) => [...window.__tcFake.calls].reverse().find((c) => c.fn === name) ?? null, fn);
const callCount = (page) => page.evaluate(() => window.__tcFake.calls.length);
const shot = (page, name) => page.screenshot({ path: `${shots}/${name}.png` });

try {
  for (const scheme of ["light", "dark"]) {
    version = 1;
    const { context, page } = await newPage(scheme);
    await page.goto(`${origin}${base}`, { waitUntil: "domcontentloaded" });
    await page.evaluate(
      ([s, token]) => {
        window.__tcFake.snapshot = s;
        window.__tcFake.token = token;
      },
      [snap({ members: [members.me] }), TOKEN],
    );

    // ---------------------------------------------------------------- create
    await page.getByRole("button", { name: "Start an online table" }).click();
    await page.getByRole("heading", { name: "Start an online table" }).waitFor();
    await page.getByRole("button", { name: "Create the table" }).click();
    t.ok(`[${scheme}] an empty name is caught before anything is sent`, (await page.getByText("Enter a name or nickname.").isVisible()) && (await callCount(page)) === 0);
    await page.getByLabel("Your name").fill("Filip");
    await page.getByText("The Journey", { exact: true }).click();
    await page.getByText("Keep it light", { exact: true }).click();
    if (scheme === "light") await shot(page, "01-create-form");
    await page.getByRole("button", { name: "Create the table" }).click();
    await page.getByText("Make yourself comfortable.").waitFor();
    const create = await lastCall(page, "tc_create_room");
    t.ok(
      `[${scheme}] create sends nickname, colour and settings only`,
      create?.args.p_name === "Filip" &&
        Number.isInteger(create.args.p_tone) &&
        create.args.p_settings.mode === "journey" &&
        create.args.p_settings.depth === 1 &&
        create.args.p_settings.turns === true &&
        Object.keys(create.args).sort().join() === "p_name,p_settings,p_tone",
      JSON.stringify(create?.args),
    );
    const link = page.getByLabel("Invite link");
    t.ok(`[${scheme}] the lobby shows the invite link with the token in the fragment`, (await link.inputValue()).endsWith(`${base}#join=${TOKEN}`));
    t.ok(`[${scheme}] decks wait for a second person`, (await page.locator(".deck-tile").count()) === 0);
    await shot(page, `02-${scheme}-lobby`);

    // ---------------------------------------------------------------- someone joins
    await serverSet(page, snap({ members: [members.me, members.bo, members.cy] }));
    await page.getByRole("heading", { name: "What are we curious about?" }).waitFor();
    t.ok(`[${scheme}] a broadcast makes the browser fetch and show the new roster`, (await page.locator("ul.seats > li").count()) === 3);
    t.ok(`[${scheme}] arrivals are announced`, await page.getByText("Bo joined the table.").isVisible());
    await page.evaluate((ids) => window.__tcFake.setPresence(ids), [ME, BO]);
    await page.waitForTimeout(100);
    t.ok(`[${scheme}] presence shows as a neutral connection dot`, (await page.locator(".seat .presence--away").count()) === 1);

    // ---------------------------------------------------------------- draw (versioned)
    const before = await page.evaluate(() => window.__tcFake.snapshot.version);
    await replyNext(page, { ok: true, snapshot: snap({ members: [members.me, members.bo, members.cy], center: { kind: "card", cardId: "W01", note: null, others: [], choices: null }, seq: 2, used: ["W01"] }) });
    await page.getByRole("button", { name: /^Draw from What If\?/ }).click();
    await page.locator("article.ivory--card").waitFor();
    const draw = await lastCall(page);
    t.ok(
      `[${scheme}] draw carries the deck, a command id and the version it was based on`,
      draw.args.p_command === "draw" && draw.args.p_args.deck === "what-if" && /^[0-9a-f-]{36}$/.test(draw.args.p_command_id) && draw.args.p_expected_version === before,
      JSON.stringify(draw.args),
    );
    await page.waitForTimeout(800);
    await shot(page, `03-${scheme}-card`);

    // ---------------------------------------------------------------- conflict
    const theirs = snap({ members: [members.me, members.bo, members.cy], center: { kind: "card", cardId: "B05", note: null, others: [], choices: null }, seq: 3, used: ["W01", "B05"] });
    await replyNext(page, { ok: false, code: "conflict", snapshot: theirs });
    await page.getByRole("button", { name: "Skip" }).click();
    await page.getByText("Someone else just changed the table").waitFor();
    t.ok(`[${scheme}] a stale action shows the latest table instead`, (await page.locator("article.ivory--card").getAttribute("aria-label")) === "Behind the Mask card");

    // ---------------------------------------------------------------- take turns
    await serverSet(page, snap({ turns: true, turnMember: BO }));
    await page.getByRole("heading", { name: "Bo is choosing a deck" }).waitFor();
    const tiles = await page.locator(".deck-tile").evaluateAll((els) => els.map((el) => el.disabled));
    t.ok(`[${scheme}] while it's someone else's turn, the decks are shown but can't be drawn from`, tiles.length === 8 && tiles.every(Boolean), tiles.join(","));
    t.ok(
      `[${scheme}] wildcard and rounds wait for your turn too; the strip says whose turn it is`,
      (await page.getByRole("button", { name: "Wildcard", exact: true }).isDisabled()) &&
        (await page.getByRole("button", { name: /^Mind reading/ }).isDisabled()) &&
        (await page.getByText("Bo's turn to deal").isVisible()),
    );
    t.ok(`[${scheme}] the seat of whoever deals next is marked, for screen readers too`, (await page.locator(".seat--turn").count()) === 1 && (await page.locator(".seat--turn .sr-only").innerText()).includes("deals next"));
    if (scheme === "light") await shot(page, "03b-turn-other");
    await replyNext(page, { ok: true, snapshot: snap({ turns: true, turnMember: ME }) });
    await page.getByRole("button", { name: "Move the turn on" }).click();
    await page.getByRole("heading", { name: "Your turn. What are we curious about?" }).waitFor();
    const pass = await lastCall(page);
    t.ok(`[${scheme}] moving the turn on names the turn being passed`, pass.args.p_command === "pass_turn" && pass.args.p_args.from === BO && pass.args.p_expected_version === null, JSON.stringify(pass.args));
    t.ok(
      `[${scheme}] when the turn reaches you, you're told and the decks open`,
      (await page.getByText("Your turn to deal the next card").isVisible()) &&
        (await page.getByRole("button", { name: "Pass my turn" }).isVisible()) &&
        !(await page.getByRole("button", { name: "Wildcard", exact: true }).isDisabled()) &&
        !(await page.getByRole("button", { name: /^Draw from What If\?/ }).isDisabled()),
    );
    if (scheme === "light") await shot(page, "03c-turn-mine");
    await replyNext(page, { ok: false, code: "not_your_turn", snapshot: snap({ turns: true, turnMember: CY }) });
    await page.getByRole("button", { name: /^Draw from What If\?/ }).click();
    await page.getByRole("heading", { name: "Cy is choosing a deck" }).waitFor();
    t.ok(`[${scheme}] a draw the server refuses (not your turn) shows the latest table`, await page.getByText("It's someone else's turn to deal").isVisible());
    await serverSet(page, snap());
    await page.getByRole("heading", { name: "What are we curious about?" }).waitFor();
    t.ok(`[${scheme}] with turns off, nobody is marked and anyone can draw`, (await page.locator(".seat--turn").count()) === 0 && !(await page.getByRole("button", { name: /^Draw from What If\?/ }).isDisabled()));

    // ---------------------------------------------------------------- mind reading (private)
    const mind = (mine, extra = {}) => ({
      id: "r-mind",
      kind: "mind",
      status: "input",
      itemId: "M01",
      rosterCount: 3,
      doneCount: 0,
      inRoster: true,
      mine,
      result: null,
      ...extra,
    });
    await serverSet(page, snap({ center: { kind: "round" }, round: mind({ status: "pending", choice: null, share: true }), seq: 4 }));
    await page.getByRole("article", { name: "Mind reading" }).waitFor();
    t.ok(`[${scheme}] mind reading explains privacy before the reveal`, await page.getByText("Your answer stays hidden until the reveal. You choose whether to include it.").isVisible());
    t.ok(`[${scheme}] small groups are warned about inference`, await page.getByText("others may be able to work out answers").isVisible());
    await page.getByText("Mysterious fog", { exact: true }).click();
    await shot(page, `04-${scheme}-mind-answer`);
    await replyNext(page, { ok: true, snapshot: snap({ center: { kind: "round" }, round: mind({ status: "answered", choice: "M01-c", share: true }, { doneCount: 1 }), seq: 4 }) });
    await page.getByRole("button", { name: "Lock in my answer" }).click();
    await page.getByText("Locked in: C · Mysterious fog").waitFor();
    const answer = await lastCall(page);
    t.ok(
      `[${scheme}] the answer goes to the server with an explicit include choice`,
      answer.args.p_command === "respond" && answer.args.p_args.roundId === "r-mind" && answer.args.p_args.choice === "M01-c" && answer.args.p_args.share === true,
      JSON.stringify(answer.args.p_args),
    );
    t.ok(`[${scheme}] readiness is a count, not names`, await page.getByText("1 of 3 ready", { exact: false }).isVisible());
    await serverSet(page, snap({ center: { kind: "round" }, round: mind(null, { status: "revealed", doneCount: 3, result: { counts: { "M01-a": 1, "M01-b": 0, "M01-c": 1, "M01-d": 0 }, shared: 2 } }), seq: 4 }));
    await page.getByText("2 answers included. Names are never shown.").waitFor();
    await page.waitForTimeout(700);
    const fills = await page.locator(".bar__fill").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
    t.ok(`[${scheme}] the tally bars are drawn to scale`, fills[0] > 100 && fills[1] === 0 && fills[2] === fills[0] && fills[3] === 0, fills.join(","));
    t.ok(`[${scheme}] the reveal is an unnamed tally with the follow-up`, await page.getByText("What made you choose that?", { exact: true }).isVisible());
    await shot(page, `05-${scheme}-mind-reveal`);

    // ---------------------------------------------------------------- curiosity (public by design)
    await serverSet(
      page,
      snap({
        center: { kind: "round" },
        round: {
          id: "r-cur",
          kind: "curiosity",
          status: "input",
          options: [
            { cardId: "L06", votes: [BO] },
            { cardId: "E03", votes: [] },
            { cardId: "R02", votes: [CY] },
          ],
          inRoster: true,
          myChoice: null,
        },
        seq: 5,
      }),
    );
    await page.getByText("Everyone can see these choices.").waitFor();
    await page.getByRole("button", { name: /^“A harmless hill”/ }).click();
    const vote = await lastCall(page);
    t.ok(`[${scheme}] a curiosity pick sends the card index`, vote.args.p_command === "respond" && vote.args.p_args.index === 0 && vote.args.p_args.roundId === "r-cur");
    t.ok(`[${scheme}] picks show who chose what`, await page.getByText("Chosen by Bo", { exact: true }).count().then((n) => n === 1));
    await shot(page, `06-${scheme}-curiosity`);

    // ---------------------------------------------------------------- pair: opt-in then reveal
    await serverSet(
      page,
      snap({
        center: { kind: "round" },
        round: { id: "r-pair", kind: "pair", status: "opt_in", inviteId: null, rosterCount: 3, doneCount: 1, inRoster: true, mine: "pending", pair: null, lighter: false },
        seq: 6,
      }),
    );
    await page.getByRole("button", { name: "I'm in" }).click();
    const willing = await lastCall(page);
    t.ok(`[${scheme}] opting in is a private yes`, willing.args.p_command === "respond" && willing.args.p_args.willing === true);
    t.ok(`[${scheme}] the opt-in shows answers, never how many said yes`, await page.getByText("1 of 3 answered", { exact: false }).isVisible());
    await shot(page, `07-${scheme}-pair-optin`);
    await serverSet(
      page,
      snap({
        center: { kind: "round" },
        round: { id: "r-pair", kind: "pair", status: "revealed", inviteId: "P02", rosterCount: 3, doneCount: 3, inRoster: true, mine: "willing", pair: [ME, BO], lighter: false },
        seq: 7,
      }),
    );
    await page.getByText("Filip", { exact: false }).first().waitFor();
    t.ok(`[${scheme}] the pair is named and connected at the table`, (await page.locator(".pair-line").count()) === 1);
    t.ok(`[${scheme}] someone in the pair can pass`, await page.getByRole("button", { name: "Pass", exact: true }).isVisible());
    await page.waitForTimeout(700);
    await shot(page, `08-${scheme}-pair`);
    await page.getByRole("button", { name: "Pass", exact: true }).click();
    t.ok(`[${scheme}] pass sends pair_pass`, (await lastCall(page)).args.p_command === "pair_pass");

    // ---------------------------------------------------------------- private group check
    await serverSet(page, snap({ vote: { id: "v-depth", kind: "depth", target: 3, rosterCount: 3, doneCount: 1, inRoster: true, mine: "pending" }, seq: 8 }));
    await page.getByRole("heading", { name: "A little deeper? Only if everyone wants to." }).waitFor();
    await shot(page, `09-${scheme}-depth-check`);
    await page.getByRole("button", { name: "Not today" }).click();
    const rv = await lastCall(page);
    t.ok(`[${scheme}] a group-check answer is sent privately`, rv.args.p_command === "respond_vote" && rv.args.p_args.agree === false);

    // ---------------------------------------------------------------- settings drawer and invite (host)
    await serverSet(page, snap({ seq: 8 }));
    await page.getByRole("button", { name: "Table settings" }).click();
    const drawer = page.getByRole("dialog", { name: "Table settings" });
    await drawer.waitFor();
    t.ok(`[${scheme}] the roster shows who handles invites`, await drawer.getByText("Handles invites").first().isVisible());
    await page.waitForTimeout(400);
    await shot(page, `10-${scheme}-settings`);
    await drawer.getByRole("button", { name: "Remove Bo from the table" }).click();
    await page.getByRole("dialog", { name: "Remove Bo?" }).getByRole("button", { name: "Remove" }).click();
    const rm = await lastCall(page);
    t.ok(`[${scheme}] removing someone is deliberate and goes to the server`, rm.args.p_command === "remove_member" && rm.args.p_args.memberId === BO);
    await page.keyboard.press("Escape");

    // ---------------------------------------------------------------- offline
    const callsBefore = await callCount(page);
    await context.setOffline(true);
    await page.getByText("You're offline.", { exact: false }).first().waitFor();
    const tile = page.getByRole("button", { name: /^Draw from Let's Laugh/ });
    t.ok(`[${scheme}] D03 offline: actions that need the table are disabled`, await tile.isDisabled());
    t.ok(`[${scheme}] D03 offline: a screen-share fallback is offered`, await page.getByRole("button", { name: "Use screen-share instead" }).isVisible());
    t.ok(`[${scheme}] D03 offline: nothing is sent`, (await callCount(page)) === callsBefore);
    await shot(page, `11-${scheme}-offline`);
    await context.setOffline(false);
    await page.waitForFunction(() => !document.body.innerText.includes("You're offline."), null, { timeout: 8000 });
    t.ok(`[${scheme}] back online: the table refreshes and actions return`, !(await tile.isDisabled()));

    // ---------------------------------------------------------------- refresh keeps the seat (same guest)
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "What are we curious about?" }).waitFor();
    t.ok(`[${scheme}] B04 (UI) a refresh returns to the same table without a new join`, (await lastCall(page, "tc_get_snapshot")) !== null && (await page.evaluate(() => window.__tcFake.calls.filter((c) => c.fn === "tc_join_room").length)) === 0);

    // ---------------------------------------------------------------- leave
    await page.getByRole("button", { name: "Leave the table" }).click();
    await page.getByRole("dialog", { name: "Leave the table?" }).waitFor();
    await shot(page, `12-${scheme}-leave`);
    await replyNext(page, { ok: true });
    await page.getByRole("dialog", { name: "Leave the table?" }).getByRole("button", { name: "Leave", exact: true }).click();
    await page.getByRole("heading", { name: "You've left the table." }).waitFor();
    t.ok(`[${scheme}] leaving sends leave and clears this browser's guest key`, (await lastCall(page)).args.p_command === "leave" && (await page.evaluate(() => localStorage.getItem("tc-guest"))) === null);
    t.ok(`[${scheme}] nothing about the table is left in this browser`, (await page.evaluate(() => localStorage.getItem("tc-room"))) === null);
    await shot(page, `13-${scheme}-left`);
    await context.close();
  }

  // ---------------------------------------------------------------- join by link, closed table
  {
    version = 10;
    const { context, page } = await newPage("light", { width: 390, height: 844 });
    await page.goto(`${origin}${base}`, { waitUntil: "domcontentloaded" });
    await page.evaluate((s) => {
      window.__tcFake.snapshot = s;
      window.__tcFake.save();
    }, snap({ members: [{ ...members.me, isMe: false }, { ...members.bo, isMe: true }], me: { memberId: BO, isHost: false } }));
    await page.goto(`${origin}${base}#join=${TOKEN}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Join the table" }).waitFor();
    t.ok("join: the token is removed from the address bar", !page.url().includes(TOKEN));
    t.ok("join: narrow screens fit", await noHorizontalScroll(page));
    await shot(page, "14-join-narrow");
    await page.getByLabel("Your name").fill("Bo");
    await page.getByRole("button", { name: "Take a seat" }).click();
    await page.getByRole("heading", { name: "What are we curious about?" }).waitFor();
    const join = await lastCall(page, "tc_join_room");
    t.ok("join: the token and nickname go to the server", join.args.p_token === TOKEN && join.args.p_name === "Bo", JSON.stringify(join.args));
    t.ok("join: a guest who doesn't handle invites is told who does", (await page.getByRole("button", { name: "Invite people" }).count()) === 1);
    await page.getByRole("button", { name: "Invite people" }).click();
    t.ok("join: only the invite handler holds the link", await page.getByText("Filip handles invites for this table.").isVisible());
    await page.keyboard.press("Escape");
    t.ok("join: the joiner's own seat is marked", (await page.locator(".seat-strip .seat--me").innerText()).includes("Bo"));
    t.ok("join: the app bar fits a phone", await noHorizontalScroll(page));
    await page.getByRole("button", { name: "Table settings" }).click();
    t.ok("join: the mode switch is in settings on a phone", await page.getByRole("dialog", { name: "Table settings" }).getByText("How it unfolds").isVisible());
    await page.keyboard.press("Escape");
    await shot(page, "15-joined-narrow");
    await serverSet(page, snap({ members: [{ ...members.me, isMe: false }, { ...members.bo, isMe: true }], me: { memberId: BO, isHost: false }, turns: true, turnMember: ME }));
    await page.getByRole("heading", { name: "Filip is choosing a deck" }).waitFor();
    t.ok("turns: a phone shows whose turn it is and still fits", (await page.locator(".seat-strip .seat--turn").count()) === 1 && (await noHorizontalScroll(page)));
    await shot(page, "15b-turn-narrow");
    await page.evaluate(() => {
      window.__tcFake.snapshot = null;
      window.__tcFake.save();
      window.__tcFake.broadcast();
    });
    await page.getByRole("heading", { name: "This table isn't available any more." }).waitFor();
    t.ok("closed: a table that is gone ends honestly", true);
    await context.close();
  }

  // ---------------------------------------------------------------- unreachable backend
  {
    const { context, page } = await newPage("light");
    await page.goto(`${origin}${base}`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      window.__tcFake.failRpc = true;
    });
    await page.getByRole("button", { name: "Start an online table" }).click();
    await page.getByLabel("Your name").fill("Ana");
    await page.getByRole("button", { name: "Create the table" }).click();
    await page.getByText("Couldn't reach the table service").waitFor();
    t.ok("D03 an unreachable service is reported, and no table is shown", (await page.locator(".felt .deck-tile").count()) === 0);
    await context.close();
  }
} catch (e) {
  t.ok("test run completed", false, String(e).slice(0, 500));
} finally {
  await browser.close();
  server.close();
  t.done(errors.length ? ["", "Browser errors:", ...errors] : []);
}
