import { test } from "node:test";
import assert from "node:assert/strict";
import { cards, decks } from "../../src/domain/content.ts";
import {
  SEAT_ORDER,
  cleanName,
  curiosityEligible,
  curiosityTrio,
  deckStatus,
  drawFrom,
  initials,
  nextSeat,
  pairKey,
  pickPair,
  poolCards,
  tally,
} from "../../src/domain/rules.ts";
import type { Level, Playfulness } from "../../src/domain/types.ts";

function seeded(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

// A03 — no repeats until a deck is exhausted; the depth cap always holds.
test("draws never repeat until exhausted and respect depth and playfulness", () => {
  const rng = seeded();
  for (const depthCap of [1, 2, 3] as Level[]) {
    for (const playfulness of ["gentle", "mixed", "experimental"] as Playfulness[]) {
      const s = { depthCap, playfulness };
      for (const d of decks) {
        const used = new Set<string>();
        const eligible = poolCards({ decks: [d.id] }, s);
        for (let i = 0; i < eligible.length; i++) {
          const c = drawFrom({ decks: [d.id] }, s, used, rng);
          assert.ok(c, `${d.id} ran dry early`);
          assert.ok(!used.has(c.id), `repeat ${c.id}`);
          assert.ok(c.depth <= depthCap, `${c.id} deeper than cap`);
          assert.ok(playfulness !== "gentle" || c.disruption < 3, `${c.id} too disruptive for gentle`);
          used.add(c.id);
        }
        assert.equal(drawFrom({ decks: [d.id] }, s, used, rng), undefined);
        assert.deepEqual(deckStatus(d.id, s, used), { total: eligible.length, left: 0 });
      }
    }
  }
});

test("The Unspoken has nothing at 'Keep it light'; Arrival stays at depth 1", () => {
  assert.equal(poolCards({ decks: ["the-unspoken"] }, { depthCap: 1, playfulness: "mixed" }).length, 0);
  const rng = seeded(7);
  const used = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const c = drawFrom({ decks: ["lets-laugh"], maxDepth: 1 }, { depthCap: 3, playfulness: "mixed" }, used, rng);
    if (!c) break;
    assert.equal(c.depth, 1);
    used.add(c.id);
  }
});

test("'Experimental' actually favours script-breaking cards", () => {
  const rng = seeded(3);
  const share = (p: Playfulness) => {
    let n = 0;
    for (let i = 0; i < 4000; i++) if (drawFrom({ decks: ["lets-laugh"] }, { depthCap: 2, playfulness: p }, new Set(), rng)!.disruption === 3) n++;
    return n / 4000;
  };
  assert.ok(share("experimental") > share("mixed") + 0.1);
});

test("curiosity trios are three distinct decks and never sensitive", () => {
  const rng = seeded(11);
  for (let i = 0; i < 300; i++) {
    const trio = curiosityTrio({ depthCap: 3, playfulness: "mixed" }, new Set(), rng);
    assert.equal(trio.length, 3);
    assert.ok(trio.every(curiosityEligible));
    assert.equal(new Set(trio.map((c) => c.deck)).size, 3);
  }
  assert.ok(cards.filter(curiosityEligible).every((c) => c.depth <= 2 && c.deck !== "the-unspoken"));
});

test("pairs come only from the given people and avoid repeats while fresh pairs exist", () => {
  const rng = seeded(5);
  for (const n of [2, 5, 8, 12]) {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const history: string[] = [];
    for (let i = 0; i < Math.min((n * (n - 1)) / 2, 40); i++) {
      const pair = pickPair(ids, history, rng)!;
      assert.ok(ids.includes(pair[0]) && ids.includes(pair[1]) && pair[0] !== pair[1]);
      const key = pairKey(...pair);
      assert.ok(!history.includes(key), `repeat ${key} with n=${n}`);
      history.push(key);
    }
  }
  assert.equal(pickPair(["solo"], [], rng), undefined);
  const all = [pairKey("a", "b"), pairKey("a", "c"), pairKey("b", "c")];
  for (let i = 0; i < 50; i++) assert.notEqual(pairKey(...pickPair(["a", "b", "c"], all, rng)!), pairKey("b", "c"));
});

test("tally: most chosen wins, ties broken by chance, empty rounds still open a card", () => {
  const rng = seeded(9);
  assert.deepEqual(tally([0, 0, 2], 3, rng).chosen, 0);
  const seen = new Set<number>();
  for (let i = 0; i < 200; i++) seen.add(tally([0, 1], 3, rng).chosen);
  assert.deepEqual([...seen].sort(), [0, 1]);
  assert.ok([0, 1, 2].includes(tally([], 3, rng).chosen));
});

test("seats: twelve stable slots, two people sit opposite", () => {
  assert.equal(new Set(SEAT_ORDER).size, 12);
  assert.equal(Math.abs(SEAT_ORDER[0] - SEAT_ORDER[1]), 6);
  assert.equal(nextSeat([0, 6]), 3);
});

test("names: trimmed, 1–24 characters, no control characters; initials", () => {
  assert.deepEqual(cleanName("  Mia   Lopez "), { ok: true, name: "Mia Lopez" });
  assert.equal(cleanName("   ").ok, false);
  assert.equal(cleanName("x".repeat(25)).ok, false);
  assert.equal(cleanName("bad\u0007name").ok, false);
  assert.equal(cleanName("zero\u200bwidth").ok, false);
  assert.equal(cleanName("<img src=x onerror=alert(1)>").ok, false, "longer than 24");
  assert.deepEqual(cleanName("<b>Sam</b>"), { ok: true, name: "<b>Sam</b>" }, "kept as text, rendered as text");
  assert.equal(initials("Jonas van Dijk"), "JD");
  assert.equal(initials("  "), "?");
});
