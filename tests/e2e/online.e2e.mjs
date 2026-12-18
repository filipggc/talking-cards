// Real multiplayer tests against a real Supabase project (V1 acceptance B01–B10, C01–C06).
//
//   TC_SUPABASE_URL=https://<ref>.supabase.co \
//   TC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_... \
//   TC_APP_URL=http://localhost:4173/talking-cards/   (optional: also runs the two-browser checks)
//   npm run e2e:online
//
// Use a TEST project, never one with real tables in it. Every guest here is
// an independent anonymous sign-in (about 20 in total): raise
// Authentication → Rate Limits → "anonymous sign-ins" for the test, or run
// it from a network that isn't shared. Rooms are closed at the end; guest
// accounts are removed by the daily cleanup job.
//
// Status: written against the Supabase docs; NOT YET RUN against a real
// project (the build sandbox had no network). See docs/TESTING.md.
import { createClient } from "@supabase/supabase-js";
import { launch, reporter } from "./harness.mjs";

const URL = process.env.TC_SUPABASE_URL;
const KEY = process.env.TC_SUPABASE_PUBLISHABLE_KEY;
const APP = process.env.TC_APP_URL;
if (!URL || !KEY) {
  console.error("Set TC_SUPABASE_URL and TC_SUPABASE_PUBLISHABLE_KEY (a test project). Nothing was run.");
  process.exit(2);
}

const t = reporter("Online tables against a real Supabase project");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clients = [];

async function guest() {
  const c = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInAnonymously();
  if (error) throw new Error(`anonymous sign-in failed: ${error.message}`);
  clients.push(c);
  return c;
}
async function rpc(c, fn, args) {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
}
const create = (c, name, settings = {}) => rpc(c, "tc_create_room", { p_name: name, p_tone: null, p_settings: settings });
const join = (c, token, name) => rpc(c, "tc_join_room", { p_token: token, p_name: name, p_tone: null });
const snapshot = async (c, room) => (await rpc(c, "tc_get_snapshot", { p_room_id: room })).snapshot;
const cmd = (c, room, command, args = {}, version = null, id = crypto.randomUUID()) =>
  rpc(c, "tc_command", { p_room_id: room, p_command: command, p_args: args, p_command_id: id, p_expected_version: version });

async function subscribe(c, topic, onChanged = () => {}) {
  await c.realtime.setAuth();
  const ch = c.channel(topic, { config: { private: true } });
  ch.on("broadcast", { event: "changed" }, (m) => onChanged(m.payload));
  const status = await new Promise((resolve) => {
    ch.subscribe((s) => (s === "SUBSCRIBED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT") && resolve(s));
    setTimeout(() => resolve("NO_ANSWER"), 10000);
  });
  return { ch, status };
}

try {
  // ---------------------------------------------------------------- B01 create and join
  const host = await guest();
  const made = await create(host, "Host", { mode: "free-play", depth: 2 });
  const room = made.roomId;
  const token = made.inviteToken;
  t.ok("B01 a guest can create a table without any Microsoft sign-in", made.ok === true && typeof token === "string" && token.length >= 43);
  const g2 = await guest();
  const j2 = await join(g2, token, "Second");
  t.ok("B01 a second, independent guest joins with the link", j2.ok === true && j2.roomId === room);
  const s1 = await snapshot(host, room);
  t.ok("B01 both see the same room with unique seats", s1.members.length === 2 && new Set(s1.members.map((m) => m.seat)).size === 2);
  t.ok("B01 the snapshot names no internal user ids", !JSON.stringify(s1).includes((await host.auth.getUser()).data.user.id));

  // ---------------------------------------------------------------- Realtime: change notifications
  let heard = 0;
  const sub = await subscribe(g2, s1.channel, () => (heard += 1));
  t.ok("private channel: a member can subscribe", sub.status === "SUBSCRIBED", sub.status);
  const started = Date.now();
  await cmd(host, room, "set_playfulness", { playfulness: "gentle" });
  for (let i = 0; i < 30 && heard === 0; i += 1) await sleep(100);
  t.ok("Realtime: other members hear about a change", heard > 0, `${Date.now() - started} ms`);

  // ---------------------------------------------------------------- B06 forged broadcast
  const before = (await snapshot(host, room)).version;
  const forged = await sub.ch.send({ type: "broadcast", event: "changed", payload: { version: 999999, card: "U01" } });
  const hostListen = await subscribe(host, s1.channel);
  let forgedHeard = false;
  hostListen.ch.on("broadcast", { event: "changed" }, (m) => m.payload?.version === 999999 && (forgedHeard = true));
  await sub.ch.send({ type: "broadcast", event: "changed", payload: { version: 999999 } });
  await sleep(1500);
  const after = await snapshot(host, room);
  t.ok("B06 a client-sent broadcast reaches nobody", !forgedHeard, `send returned ${forged}`);
  t.ok("B06 and changes nothing", after.version === before && after.center.kind === "idle");

  // ---------------------------------------------------------------- B02 twelve seats, a thirteenth is refused
  const others = [];
  for (let i = 3; i <= 12; i += 1) {
    const g = await guest();
    const r = await join(g, token, `Guest ${i}`);
    if (r.ok) others.push(g);
  }
  const g13 = await guest();
  const r13 = await join(g13, token, "Guest 13");
  const full = await snapshot(host, room);
  t.ok("B02 exactly 12 active seats", full.members.length === 12 && new Set(full.members.map((m) => m.seat)).size === 12);
  t.ok("B02 a thirteenth guest gets a clear refusal", r13.ok === false && r13.code === "room_full", JSON.stringify(r13));
  const again = await join(g2, token, "Second");
  t.ok("B02 a join retry does not take a second seat", again.ok === true && (await snapshot(host, room)).members.length === 12);

  // ---------------------------------------------------------------- B03 concurrent draws
  const v = (await snapshot(host, room)).version;
  const [a, b] = await Promise.all([
    cmd(host, room, "draw", { deck: "what-if" }, v),
    cmd(g2, room, "draw", { deck: "lets-laugh" }, v),
  ]);
  const winners = [a, b].filter((r) => r.ok).length;
  const conflict = [a, b].find((r) => !r.ok);
  const sa = await snapshot(host, room);
  const sb = await snapshot(g2, room);
  t.ok("B03 two simultaneous draws: exactly one is accepted", winners === 1 && conflict?.code === "conflict", JSON.stringify([a.code, b.code]));
  t.ok("B03 everyone converges on the same version and card", sa.version === sb.version && sa.center.cardId === sb.center.cardId);

  // ---------------------------------------------------------------- B07 idempotent retries, stale round ids
  const id = crypto.randomUUID();
  const first = await cmd(host, room, "skip", {}, sa.version, id);
  const repeat = await cmd(host, room, "skip", {}, sa.version, id);
  const sr = await snapshot(host, room);
  t.ok("B07 a repeated command id has no second effect", first.ok && repeat.replayed === true && sr.version === first.snapshot.version);
  const stale = await cmd(host, room, "respond", { roundId: crypto.randomUUID(), choice: null }, null);
  t.ok("B07 a stale round id is rejected", stale.ok === false && stale.code === "stale_round");

  // ---------------------------------------------------------------- C01/C02 mind reading
  const v2 = (await snapshot(host, room)).version;
  const mr = await cmd(host, room, "start_round", { kind: "mind" }, v2);
  const round = mr.snapshot.round;
  const item = round.itemId;
  const everyone = [host, g2, ...others];
  for (const [i, g] of everyone.entries()) {
    if (i === everyone.length - 1) break; // one person stays undecided for now
    const share = i % 3 !== 0;
    const choice = i % 4 === 3 ? null : `${item}-${"abcd"[i % 4]}`;
    await cmd(g, room, "respond", { roundId: round.id, choice, share });
  }
  const peek = await snapshot(g2, room);
  // Option ids look like "M03-b". Before the reveal, the only one in a member's
  // snapshot may be their own answer.
  const optionIds = (json) => json.match(new RegExp(`${item}-[abcd]`, "g")) ?? [];
  t.ok("C01 before the reveal another member sees only counts", peek.round.result === null && peek.round.doneCount === 11);
  t.ok(
    "C01 nobody else's answer is in a member's snapshot",
    optionIds(JSON.stringify(peek)).join() === peek.round.mine.choice,
    optionIds(JSON.stringify(peek)).join(),
  );
  const hostPeek = await snapshot(host, room);
  const { mine: _hostMine, ...hostRest } = hostPeek.round;
  const { mine: _guestMine, ...guestRest } = peek.round;
  t.ok("C01 the creator sees no more than anyone else", JSON.stringify(hostRest) === JSON.stringify(guestRest));
  const tableDirect = await host.schema("tc_private").from("round_inputs").select("*");
  t.ok("C01 private tables are not reachable through the API", Boolean(tableDirect.error), tableDirect.error?.message ?? "readable!");
  const revealed = await cmd(host, room, "close_round", { roundId: round.id }, (await snapshot(host, room)).version);
  const res = revealed.snapshot.round.result;
  const sum = Object.values(res.counts).reduce((x, y) => x + y, 0);
  t.ok("C02 passes and private answers are not counted; the round can finish", sum === res.shared && res.shared < 11);

  // ---------------------------------------------------------------- C03 curiosity
  const v3 = (await snapshot(host, room)).version;
  const cur = await cmd(host, room, "start_round", { kind: "curiosity" }, v3);
  const cr = cur.snapshot.round;
  await cmd(host, room, "respond", { roundId: cr.id, index: 0 });
  await cmd(g2, room, "respond", { roundId: cr.id, index: 1 });
  await cmd(g2, room, "respond", { roundId: cr.id, index: 0 }); // changed mind: counts once
  const cs = await snapshot(others[0], room);
  t.ok("C03 positions are shared and a changed vote counts once", cs.round.options[0].votes.length === 2 && cs.round.options[1].votes.length === 0);
  const opened = await cmd(others[0], room, "close_round", { roundId: cr.id }, cs.version);
  t.ok("C03 the server opens the most chosen card, once", opened.ok && opened.snapshot.center.cardId === cr.options[0].cardId);

  // ---------------------------------------------------------------- C04 pairs from willing people only
  const v4 = (await snapshot(host, room)).version;
  const pr = await cmd(host, room, "start_round", { kind: "pair" }, v4);
  const willingIds = [];
  for (const [i, g] of everyone.entries()) {
    const willing = i === 2 || i === 5 || i === 7;
    const r = await cmd(g, room, "respond", { roundId: pr.snapshot.round.id, willing });
    if (willing) willingIds.push(r.snapshot?.me?.memberId ?? (await snapshot(g, room)).me.memberId);
  }
  const ps = await snapshot(host, room);
  t.ok("C04 the pair comes only from people who said yes", ps.round?.status === "revealed" && ps.round.pair.every((m) => willingIds.includes(m)), JSON.stringify(ps.round?.pair));
  t.ok("C04 nobody sees how many said yes", !("willingCount" in ps.round));
  await cmd(host, room, "clear", {}, ps.version);

  // ---------------------------------------------------------------- C06 depth needs everyone, privately
  const dv = await cmd(host, room, "start_vote", { kind: "depth", target: 3 });
  for (const [i, g] of everyone.entries()) await cmd(g, room, "respond_vote", { voteId: dv.snapshot.vote.id, agree: i !== 4 });
  const d1 = await snapshot(host, room);
  t.ok("C06 one private no keeps depth, and no one is named", d1.depthCap === 2 && !/Guest 5/.test(d1.notice?.text ?? ""));
  const dv2 = await cmd(host, room, "start_vote", { kind: "depth", target: 3 });
  for (const g of everyone) await cmd(g, room, "respond_vote", { voteId: dv2.snapshot.vote.id, agree: true });
  t.ok("C06 everyone saying yes opens depth 3", (await snapshot(host, room)).depthCap === 3);

  // ---------------------------------------------------------------- C05 leaving mid-round, late arrival
  const leaver = others.pop();
  const v5 = (await snapshot(host, room)).version;
  const late = await cmd(host, room, "start_round", { kind: "mind" }, v5);
  await cmd(leaver, room, "leave");
  const lateGuest = await guest();
  const lj = await join(lateGuest, token, "Late");
  t.ok("C06 a newcomer resets depth to 2", lj.ok && lj.snapshot.depthCap === 2);
  const lr = await cmd(lateGuest, room, "respond", { roundId: late.snapshot.round.id, choice: null });
  t.ok("C05 a late arrival watches this round and joins the next", lr.ok === false && lr.code === "not_in_round");
  for (const g of [host, g2, ...others]) await cmd(g, room, "respond", { roundId: late.snapshot.round.id, choice: null });
  t.ok("C05 the remaining people can finish without the one who left", (await snapshot(host, room)).round?.status === "revealed");

  // ---------------------------------------------------------------- B05 another room's data and channel
  const outsider = await guest();
  const other = await create(outsider, "Outsider");
  const crossRead = await rpc(host, "tc_get_snapshot", { p_room_id: other.roomId });
  const crossWrite = await cmd(host, other.roomId, "draw", { deck: "what-if" }, 1);
  t.ok("B05 no reading another room", crossRead.ok === false && crossRead.code === "not_member");
  t.ok("B05 no writing to another room", crossWrite.ok === false && crossWrite.code === "not_member");
  const cross = await subscribe(host, other.snapshot.channel);
  t.ok("B05 no subscribing to another room's channel", cross.status !== "SUBSCRIBED", cross.status);
  const direct = await host.from("rooms").select("*");
  t.ok("B05 no direct table access", Boolean(direct.error));

  // ---------------------------------------------------------------- B08 the creator leaves
  await cmd(host, room, "leave");
  const b8 = await snapshot(g2, room);
  const v8 = b8.version;
  t.ok("B08 the table stays open and invites pass to the longest-present member", b8.members.some((m) => m.isHost) && b8.me.isHost === true);
  const stillPlays = await cmd(g2, room, "draw", { deck: "what-if" }, v8);
  t.ok("B08 and it stays playable", stillPlays.ok);

  // ---------------------------------------------------------------- B09 a closed table's link stops working
  for (const g of [g2, ...others, lateGuest]) await cmd(g, room, "leave");
  const afterClose = await guest();
  const dead = await join(afterClose, token, "Too late");
  t.ok("B09 a closed table's invite is refused", dead.ok === false && dead.code === "invite_invalid");
  await cmd(outsider, other.roomId, "leave");

  // ---------------------------------------------------------------- browser checks (B01 UI, B04, B10)
  if (APP) {
    const browser = await launch();
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hp = await hostCtx.newPage();
    await hp.goto(APP);
    await hp.getByRole("button", { name: "Start an online table" }).click();
    await hp.getByLabel("Your name").fill("<b>Ana</b>");
    await hp.getByRole("button", { name: "Create the table" }).click();
    const link = await hp.getByLabel("Invite link").inputValue();
    const gp = await guestCtx.newPage();
    await gp.goto(link);
    await gp.getByLabel("Your name").fill("Bo");
    await gp.getByRole("button", { name: "Take a seat" }).click();
    await gp.getByRole("heading", { name: "What are we curious about?" }).waitFor();
    await hp.getByRole("heading", { name: "What are we curious about?" }).waitFor({ timeout: 10000 });
    t.ok("B01 two isolated browsers share one table", (await hp.locator("ul.seats > li").count()) === 2);
    t.ok("B10 markup in a name is shown as text", await gp.getByText("<b>Ana</b>", { exact: true }).first().isVisible());
    const tDraw = Date.now();
    await hp.getByRole("button", { name: /^Draw from What If\?/ }).click();
    await gp.locator("article.ivory--card").waitFor({ timeout: 10000 });
    t.ok("Realtime in the browser: the other person sees the card", true, `${Date.now() - tDraw} ms`);
    const seat = await gp.locator(".seat--me").innerText();
    await gp.reload();
    await gp.locator("article.ivory--card").waitFor({ timeout: 15000 });
    t.ok("B04 a refresh restores the same seat and the current card", (await gp.locator(".seat--me").innerText()) === seat);
    await gp.getByRole("button", { name: "Leave the table" }).click();
    await gp.getByRole("dialog", { name: "Leave the table?" }).getByRole("button", { name: "Leave", exact: true }).click();
    await hp.getByRole("button", { name: "Leave the table" }).click();
    await hp.getByRole("dialog", { name: "Leave the table?" }).getByRole("button", { name: "Leave", exact: true }).click();
    await browser.close();
  } else {
    t.ok("browser checks skipped (set TC_APP_URL to a build configured for this project)", true);
  }
} catch (e) {
  t.ok("test run completed", false, String(e).slice(0, 500));
} finally {
  for (const c of clients) c.removeAllChannels?.();
  t.done();
}
