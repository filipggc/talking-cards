import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LIBRARY_FILE,
  SETUP_FILE,
  librarySql,
  migrationFiles,
  migrationsDir,
  setupSql,
} from "../../scripts/generate-sql.ts";
import { PLAYFULNESS_WEIGHTS, SEAT_ORDER } from "../../src/domain/rules.ts";
import { SERVER_COMMANDS, VERSIONED } from "../../src/transport/commands.ts";

// Static checks of the database migrations. They do not replace running the
// SQL (see tc_private.self_test() and docs/TESTING.md); they catch drift
// between the browser and the server, misspelt columns and missing grants.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f: string) => readFileSync(join(migrationsDir, f), "utf8");
const files = migrationFiles();
const stripComments = (s: string) => s.replace(/--[^\n]*/g, "");
const game = stripComments(read(files.find((f) => f.endsWith("_tc_game.sql"))!));
const all = files.map((f) => stripComments(read(f))).join("\n");

function tableColumns(): Record<string, Set<string>> {
  const schema = stripComments(read(files.find((f) => f.endsWith("_tc_schema.sql"))!));
  const out: Record<string, Set<string>> = {};
  for (const m of schema.matchAll(/create table if not exists tc_private\.(\w+) \(([\s\S]*?)\n\);/g)) {
    const cols = new Set<string>();
    for (const line of m[2].split("\n")) {
      const c = line.match(/^\s{2}([a-z_]+)\s+(uuid|text|smallint|integer|bigint|boolean|bytea|jsonb|timestamptz)\b/);
      if (c) cols.add(c[1]);
    }
    out[m[1]] = cols;
  }
  return out;
}
const columns = tableColumns();

function topLevelSplit(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = false;
  let cur = "";
  for (const ch of s) {
    if (ch === "'") quote = !quote;
    if (!quote && ch === "(") depth++;
    if (!quote && ch === ")") depth--;
    if (!quote && depth === 0 && ch === ",") {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts;
}

test("generated library seed and setup bundle are up to date", () => {
  assert.equal(read(LIBRARY_FILE), librarySql());
  assert.equal(readFileSync(SETUP_FILE, "utf8"), setupSql());
});

test("tables parsed from the schema", () => {
  for (const t of ["rooms", "room_members", "room_invites", "rounds", "round_inputs", "processed_commands", "cards"]) {
    assert.ok(columns[t]?.size, `table ${t}`);
  }
  assert.ok(columns.rooms.has("current_vote") && columns.rounds.has("secret"));
});

test("record-variable field references name real columns", () => {
  const vars: Record<string, string> = {
    v_room: "rooms",
    v_me: "room_members",
    v_member: "room_members",
    v_invite: "room_invites",
    v_round: "rounds",
    v_new: "rounds",
    v_rd: "rounds",
    v_vt: "rounds",
  };
  for (const m of game.matchAll(/\b(v_room|v_me|v_member|v_invite|v_round|v_new|v_rd|v_vt)\.([a-z_]+)/g)) {
    assert.ok(columns[vars[m[1]]].has(m[2]), `${m[1]}.${m[2]} is not a column of ${vars[m[1]]}`);
  }
});

test("table-alias references name real columns", () => {
  const aliases: Record<string, string> = {
    rm: "rooms",
    m: "room_members",
    inv: "room_invites",
    x: "rounds",
    i: "round_inputs",
    ri: "round_inputs",
    pc: "processed_commands",
    c: "cards",
    mi: "mind_items",
    pi: "pair_invites",
  };
  const realtime = stripComments(read(files.find((f) => f.endsWith("_tc_realtime.sql"))!));
  for (const src of [game, realtime]) {
    for (const m of src.matchAll(/\b(rm|m|inv|x|i|ri|pc|c|mi|pi)\.([a-z_]+)\b/g)) {
      const table = aliases[m[1]];
      const extra = table === "mind_items" || table === "pair_invites" ? new Set(["id", "depth", "options"]) : new Set<string>();
      assert.ok(columns[table]?.has(m[2]) || extra.has(m[2]), `${m[1]}.${m[2]} is not a column of ${table}`);
    }
  }
});

test("UPDATE ... SET and INSERT column lists name real columns", () => {
  for (const m of all.matchAll(/update tc_private\.(\w+)\s+set\s+([\s\S]*?)\s+where\s/g)) {
    for (const assignment of topLevelSplit(m[2])) {
      const col = assignment.trim().match(/^([a-z_]+)\s*=/);
      assert.ok(col, `unparsed assignment in update of ${m[1]}: ${assignment.trim().slice(0, 60)}`);
      assert.ok(columns[m[1]]?.has(col[1]), `update ${m[1]} sets unknown column ${col[1]}`);
    }
  }
  for (const m of all.matchAll(/insert into tc_private\.(\w+) \(([^)]*)\)/g)) {
    if (!columns[m[1]]) continue; // library tables are checked by the generator itself
    for (const col of m[2].split(",").map((c) => c.trim())) assert.ok(columns[m[1]].has(col), `insert ${m[1]}.${col}`);
  }
});

test("every tc_private reference points at a table or function defined in the migrations", () => {
  const defined = new Set<string>([
    ...Object.keys(columns),
    "mind_items",
    "pair_invites",
    "stages",
    ...[...all.matchAll(/create or replace function tc_private\.(\w+)/g)].map((m) => m[1]),
  ]);
  for (const m of all.matchAll(/tc_private\.(\w+)/g)) {
    assert.ok(defined.has(m[1]) || m[1] === "rooms", `undefined tc_private.${m[1]}`);
  }
});

test("blocks are balanced in every migration", () => {
  for (const f of files) {
    const s = stripComments(read(f));
    assert.equal((s.match(/\$\$/g) ?? []).length % 2, 0, `${f}: unbalanced $$`);
    const count = (re: RegExp) => (s.match(re) ?? []).length;
    assert.equal(count(/^\s*begin\s*$/gm), count(/^\s*end;?\s*$/gm), `${f}: begin/end`);
    assert.equal(count(/^\s*if\b/gm), count(/^\s*end if;/gm), `${f}: if/end if`);
    assert.equal(count(/\bloop\s*$/gm), count(/^\s*end loop;/gm), `${f}: loop/end loop`);
  }
  assert.equal((game.match(/^\s*case p_command\s*$/gm) ?? []).length, 1);
  assert.equal((game.match(/^\s*end case;/gm) ?? []).length, 1);
});

test("public functions: SECURITY DEFINER, empty search_path, callable only by signed-in guests", () => {
  const blocks = [...all.matchAll(/create or replace function public\.(\w+)\(([\s\S]*?)\n\$\$;/g)];
  assert.deepEqual(blocks.map((b) => b[1]).sort(), ["tc_command", "tc_create_room", "tc_get_snapshot", "tc_join_room"]);
  for (const [, name, body] of blocks) {
    assert.match(body, /security definer/, name);
    assert.match(body, /set search_path = ''/, name);
    assert.match(all, new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon;`), `${name} revoke`);
    assert.match(all, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`), `${name} grant`);
  }
  assert.doesNotMatch(all, /grant[^;]*\bto anon\b/i, "nothing is granted to anon");
  assert.doesNotMatch(all, /alter table realtime\.messages/i, "never ALTER realtime.messages (it is not ours)");
  // Every tc_private function pins its search_path except the manual self-test.
  for (const m of all.matchAll(/create or replace function tc_private\.(\w+)\(([\s\S]*?)\nas \$\$/g)) {
    if (m[1] === "self_test") continue;
    assert.match(m[2], /set search_path = ''/, `tc_private.${m[1]}`);
  }
});

test("rules mirrored in SQL match src/domain/rules.ts", () => {
  const weight = game.match(/function tc_private\.weight[\s\S]*?\$\$;/)![0];
  const arr = (name: string) => weight.match(new RegExp(`'${name}' then \\(array\\[([^\\]]+)\\]`))![1].split(",").map(Number);
  assert.deepEqual(arr("gentle"), PLAYFULNESS_WEIGHTS.gentle);
  assert.deepEqual(arr("experimental"), PLAYFULNESS_WEIGHTS.experimental);
  assert.deepEqual(
    weight.match(/else \(array\[([^\]]+)\]/)![1].split(",").map(Number),
    PLAYFULNESS_WEIGHTS.mixed,
  );
  const seats = game.match(/unnest\(array\[([0-9, ]+)\]::smallint\[\]\)/)![1].split(",").map(Number);
  assert.deepEqual(seats, [...SEAT_ORDER]);
});

test("client and server agree on command names and on which need a version", () => {
  const serverCommands = new Set([...game.matchAll(/^\s*when '(\w+)' then\s*$/gm)].map((m) => m[1]));
  assert.deepEqual([...serverCommands].sort(), [...SERVER_COMMANDS].sort());
  const versionedSql = game.match(/if p_command in \(([^)]*)\)\s*and p_expected_version/)![1];
  const serverVersioned = new Set([...versionedSql.matchAll(/'(\w+)'/g)].map((m) => m[1]));
  assert.deepEqual([...serverVersioned].sort(), [...VERSIONED].sort());
});

test("the server snapshot has exactly the fields the UI types declare", () => {
  const ts = readFileSync(join(root, "src", "domain", "snapshot.ts"), "utf8");
  const fieldsOf = (iface: string) => {
    const body = ts.match(new RegExp(`export interface ${iface} \\{([\\s\\S]*?)\\n\\}`))![1];
    return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]).sort();
  };
  const sqlKeys = (fn: string, marker: RegExp) => {
    const body = game.match(new RegExp(`function tc_private\\.${fn}[\\s\\S]*?\\n\\$\\$;`))![0];
    const block = body.slice(body.search(marker));
    return [...block.matchAll(/'(\w+)', /g)].map((m) => m[1]);
  };
  const snapshotKeys = new Set(sqlKeys("snapshot", /return jsonb_build_object\(\s*'transport'/));
  for (const f of fieldsOf("RoomSnapshot")) assert.ok(snapshotKeys.has(f), `snapshot lacks ${f}`);
  const memberKeys = new Set(sqlKeys("snapshot", /'id', m\.id/));
  for (const f of fieldsOf("MemberView")) assert.ok(memberKeys.has(f), `member lacks ${f}`);
  const roundKeys = new Set(sqlKeys("round_view", /if v_rd\.kind = 'mind'/));
  for (const iface of ["MindRound", "CuriosityRound", "PairRound"]) {
    for (const f of fieldsOf(iface)) assert.ok(roundKeys.has(f), `${iface}.${f} missing in round_view`);
  }
  const voteKeys = new Set(sqlKeys("vote_view", /return jsonb_build_object/));
  for (const f of fieldsOf("VoteView")) assert.ok(voteKeys.has(f), `VoteView.${f} missing`);
});
