import { test } from "node:test";
import assert from "node:assert/strict";
import { cardById } from "../../src/domain/content.ts";
import { LocalTable } from "../../src/transport/local.ts";

function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const table = () => new LocalTable({}, seeded());

test("works with no backend: draw, skip, clear", () => {
  const t = table();
  assert.ok(t.apply({ type: "draw", deck: "lets-laugh" }).ok);
  const first = t.getSnapshot().center;
  assert.equal(first.kind, "card");
  assert.ok(t.apply({ type: "skip" }).ok);
  const second = t.getSnapshot().center;
  assert.ok(second.kind === "card" && first.kind === "card" && second.cardId !== first.cardId);
  assert.equal(second.kind === "card" && second.note, "Let's try something else.");
  assert.ok(t.apply({ type: "clear" }).ok);
  assert.equal(t.getSnapshot().center.kind, "idle");
});

test("A03: a deck runs out, then a deliberate reshuffle restores it", () => {
  const t = table();
  for (let i = 0; i < 12; i++) assert.ok(t.apply({ type: "draw", deck: "lets-laugh" }).ok);
  assert.deepEqual(t.apply({ type: "draw", deck: "lets-laugh" }), { ok: false, code: "deck_empty" });
  assert.equal(t.getSnapshot().decks["lets-laugh"].left, 0);
  t.apply({ type: "reshuffle", deck: "lets-laugh" });
  assert.equal(t.getSnapshot().decks["lets-laugh"].left, 12);
});

test("A04: the Journey never advances by itself; stages can be revisited or skipped", () => {
  const t = table();
  t.apply({ type: "set-mode", mode: "journey" });
  for (let i = 0; i < 5; i++) t.apply({ type: "draw-stage" });
  assert.equal(t.getSnapshot().stage, "arrival", "drawing does not move the stage");
  const center = t.getSnapshot().center;
  assert.ok(center.kind === "card" && cardById[center.cardId].depth === 1, "Arrival stays light");
  t.apply({ type: "set-stage", stage: "encountering" });
  t.apply({ type: "set-stage", stage: "opening" });
  assert.equal(t.getSnapshot().stage, "opening");
  t.apply({ type: "set-stage", stage: "closing" });
  assert.equal(t.getSnapshot().center.kind, "closing");
});

test("depth: a newcomer resets 'Open to depth'; lowering removes a deeper card", () => {
  const t = table();
  t.apply({ type: "add-person", name: "Mia" });
  t.apply({ type: "raise-depth", to: 3 });
  assert.equal(t.getSnapshot().depthCap, 3);
  t.apply({ type: "add-person", name: "Jonas" });
  assert.equal(t.getSnapshot().depthCap, 2);
  assert.ok(t.getSnapshot().notice?.text.includes("until everyone agrees again"));

  t.apply({ type: "raise-depth", to: 3 });
  for (let i = 0; i < 12; i++) {
    t.apply({ type: "draw", deck: "the-unspoken" });
    const c = t.getSnapshot().center;
    if (c.kind === "card" && cardById[c.cardId].depth === 3) break;
  }
  const c = t.getSnapshot().center;
  assert.ok(c.kind === "card" && cardById[c.cardId].depth === 3);
  t.apply({ type: "lower-depth", to: 2 });
  assert.equal(t.getSnapshot().center.kind, "idle");
});

test("names: duplicates rejected, 12 seats maximum, seats stay stable", () => {
  const t = table();
  for (let i = 1; i <= 12; i++) assert.ok(t.apply({ type: "add-person", name: `Person ${i}` }).ok);
  assert.deepEqual(t.apply({ type: "add-person", name: "Thirteen" }), { ok: false, code: "room_full" });
  const seatOf = (name: string) => t.getSnapshot().members.find((m) => m.name === name)!.seat;
  const before = seatOf("Person 7");
  t.apply({ type: "remove-person", memberId: t.getSnapshot().members[0].id });
  assert.equal(seatOf("Person 7"), before);
  assert.deepEqual(t.apply({ type: "add-person", name: "person 7" }), { ok: false, code: "name_taken" });
});

test("screen-share mechanics: mind reading counts down, curiosity keeps the others available, pairs need two", () => {
  const t = table();
  assert.deepEqual(t.apply({ type: "start-round", kind: "pair" }), { ok: false, code: "need_two" });
  t.apply({ type: "add-person", name: "Ana" });
  t.apply({ type: "add-person", name: "Ben" });
  assert.ok(t.apply({ type: "start-round", kind: "pair" }).ok);
  const pair = t.getSnapshot().round;
  assert.ok(pair?.kind === "pair" && pair.pair?.length === 2);

  t.apply({ type: "start-round", kind: "mind" });
  const mind = t.getSnapshot().round!;
  t.apply({ type: "close-round", roundId: mind.id });
  assert.equal(t.getSnapshot().round?.kind === "mind" && t.getSnapshot().round?.status, "count");
  t.apply({ type: "close-round", roundId: mind.id });
  assert.equal(t.getSnapshot().round?.kind === "mind" && t.getSnapshot().round?.status, "revealed");

  t.apply({ type: "start-round", kind: "curiosity" });
  const cur = t.getSnapshot().round!;
  assert.ok(cur.kind === "curiosity" && cur.options.length === 3);
  t.apply({ type: "pick-option", roundId: cur.id, index: 1 });
  const center = t.getSnapshot().center;
  assert.ok(center.kind === "card" && center.others.length === 2);
  if (center.kind === "card") {
    assert.ok(t.apply({ type: "open-card", cardId: center.others[0] }).ok);
    assert.ok(!t.apply({ type: "open-card", cardId: "L01" }).ok || center.others.includes("L01"));
  }
});

test("online-only commands are refused honestly in screen-share mode", () => {
  const t = table();
  assert.deepEqual(t.apply({ type: "propose-end" }), { ok: false, code: "not_available" });
  assert.deepEqual(t.apply({ type: "rotate-invite" }), { ok: false, code: "not_available" });
});

test("closing the table forgets everything", async () => {
  const t = table();
  t.apply({ type: "add-person", name: "Mia" });
  t.apply({ type: "draw", deck: "what-if" });
  await t.leave();
  const s = t.getSnapshot();
  assert.equal(s.members.length, 0);
  assert.equal(s.center.kind, "idle");
  assert.equal(s.decks["what-if"].left, 12);
});
