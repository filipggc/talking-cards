import { test } from "node:test";
import assert from "node:assert/strict";
import { cards, decks, mindReading, pairInvitations, stages } from "../../src/domain/content.ts";

// A02 — the curated library: eight named decks, 100 cards, stable IDs, valid metadata.

test("eight decks with the contract names and stable IDs", () => {
  assert.deepEqual(
    decks.map((d) => d.id),
    ["lets-laugh", "behind-the-mask", "the-unspoken", "through-your-eyes", "lets-disagree", "what-if", "down-the-rabbit-hole", "wildcards"],
  );
  assert.deepEqual(
    decks.map((d) => d.name),
    ["Let's Laugh", "Behind the Mask", "The Unspoken", "Through Your Eyes", "Let's Disagree", "What If?", "Down the Rabbit Hole", "Wildcards"],
  );
});

test("100 curated cards: 7 decks × 12 + 16 Wildcards, unique IDs", () => {
  assert.equal(cards.length, 100);
  assert.equal(new Set(cards.map((c) => c.id)).size, 100);
  for (const d of decks) assert.equal(cards.filter((c) => c.deck === d.id).length, d.id === "wildcards" ? 16 : 12, d.id);
});

test("every card has valid metadata and a real prompt", () => {
  for (const c of cards) {
    assert.ok([1, 2, 3].includes(c.depth) && [1, 2, 3].includes(c.disruption), c.id);
    assert.ok(c.text.trim().length > 10 && c.teaser.trim().length > 2, c.id);
    assert.equal(c.schemaVersion, 1);
    assert.equal(c.source, "curated");
    assert.ok(c.mechanics.includes("classic-draw"), c.id);
    assert.ok(["open", "round", "pair", "self-first"].includes(c.format), c.id);
  }
});

test("no deck is classified at a single intensity", () => {
  for (const d of decks) {
    const levels = new Set(cards.filter((c) => c.deck === d.id).map((c) => `${c.depth}/${c.disruption}`));
    assert.ok(levels.size > 1, d.id);
  }
});

test("Appendix A prompts are kept verbatim where spot-checked", () => {
  const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
  assert.equal(byId.L01.text, "If our team were a sitcom, what would the running gag be?");
  assert.equal(byId.B12.depth, 3);
  assert.ok(byId.U08.text.endsWith("No names needed."));
  assert.equal(byId.X11.title, "The Elephant");
  assert.deepEqual([byId.X11.depth, byId.X11.disruption], [3, 3]);
  assert.deepEqual([byId.R12.depth, byId.R12.disruption], [3, 2]);
});

test("mechanic content: 8 mind-reading items with 2–4 options, 8 pair invitations, 5 stages", () => {
  assert.equal(mindReading.length, 8);
  for (const m of mindReading) {
    assert.ok(m.options.length >= 2 && m.options.length <= 4, m.id);
    assert.equal(new Set(m.options.map((o) => o.id)).size, m.options.length, m.id);
  }
  assert.equal(pairInvitations.length, 8);
  for (const p of pairInvitations) assert.ok(p.text && p.lighter, p.id);
  assert.deepEqual(
    stages.map((s) => s.id),
    ["arrival", "opening", "exploring", "encountering", "closing"],
  );
});
