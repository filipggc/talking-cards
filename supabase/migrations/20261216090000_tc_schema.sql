-- Talking Cards V1 · 1/6 · Schema
--
-- Everything lives in the private schema tc_private, which the Data API does
-- not expose. Browsers reach it only through four SECURITY DEFINER functions in
-- public (…_tc_game.sql). Each derives the caller from auth.uid() and checks
-- room membership itself; no client ever selects or writes these tables.

create schema if not exists tc_private;
revoke all on schema tc_private from public;
revoke all on schema tc_private from anon, authenticated;
alter default privileges in schema tc_private revoke execute on functions from public;

-- ---------------------------------------------------------------- library
-- Metadata only (prompts live in the client bundle). Seeded by …_tc_library.sql,
-- which scripts/generate-sql.ts generates from src/domain/content.ts.

create table if not exists tc_private.cards (
  id text primary key,
  deck text not null,
  depth smallint not null check (depth between 1 and 3),
  disruption smallint not null check (disruption between 1 and 3),
  curiosity boolean not null,
  schema_version smallint not null
);

create table if not exists tc_private.mind_items (
  id text primary key,
  depth smallint not null check (depth between 1 and 3),
  options text[] not null
);

create table if not exists tc_private.pair_invites (
  id text primary key
);

create table if not exists tc_private.stages (
  id text primary key,
  position smallint not null,
  decks text[] not null,
  max_depth smallint
);

-- ---------------------------------------------------------------- rooms

create table if not exists tc_private.rooms (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '4 hours',
  status text not null default 'open' check (status in ('open', 'closed')),
  locked boolean not null default false,
  host_member uuid,                      -- logistics only: invite, lock, removal
  topic_epoch integer not null default 1, -- bumped to rotate the private channel
  version bigint not null default 1,      -- every committed change increments it
  seq integer not null default 0,         -- new object in the centre (animation key)
  mode text not null default 'free-play' check (mode in ('free-play', 'journey')),
  stage text not null default 'arrival',
  session_length smallint not null default 30 check (session_length in (15, 30, 60)),
  playfulness text not null default 'mixed' check (playfulness in ('gentle', 'mixed', 'experimental')),
  depth_cap smallint not null default 2 check (depth_cap between 1 and 3),
  center text not null default 'idle' check (center in ('idle', 'card', 'round', 'closing')),
  current_card text,
  card_note text,
  card_pool jsonb,
  card_others text[] not null default '{}',
  card_choices jsonb,
  current_round uuid,
  current_vote uuid,
  used_cards text[] not null default '{}',
  used_mind text[] not null default '{}',
  used_pairs text[] not null default '{}',
  pair_history text[] not null default '{}',
  notice jsonb,
  turns boolean not null default true,    -- take turns: only turn_member may deal the next card
  turn_member uuid,                       -- whose turn it is to deal (null: anyone may take it)
  card_by uuid                            -- who dealt the card in the centre (may run its follow-up)
);
-- Tables created before turn-taking existed.
alter table tc_private.rooms add column if not exists turns boolean not null default true;
alter table tc_private.rooms add column if not exists turn_member uuid;
alter table tc_private.rooms add column if not exists card_by uuid;

create table if not exists tc_private.room_invites (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references tc_private.rooms (id) on delete cascade,
  token_hash bytea not null unique,       -- sha256 of the token; the token itself is never stored
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index if not exists room_invites_room on tc_private.room_invites (room_id);

create table if not exists tc_private.room_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references tc_private.rooms (id) on delete cascade,
  user_id uuid not null,                  -- auth.users id; never leaves the server
  display_name text not null check (char_length(display_name) between 1 and 24),
  tone smallint not null check (tone between 0 and 11),
  seat smallint not null check (seat between 0 and 11),
  status text not null default 'active' check (status in ('active', 'left', 'removed')),
  joined_at timestamptz not null default clock_timestamp(), -- distinct within one transaction: orders host hand-off
  left_at timestamptz,
  unique (room_id, user_id)               -- several tabs of one guest are one member
);
create unique index if not exists room_members_one_seat on tc_private.room_members (room_id, seat) where status = 'active';
create index if not exists room_members_user on tc_private.room_members (user_id) where status = 'active';

-- Mechanic rounds and private group checks ("votes") share one table.
create table if not exists tc_private.rounds (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references tc_private.rooms (id) on delete cascade,
  kind text not null check (kind in ('mind', 'curiosity', 'pair', 'depth', 'end')),
  status text not null check (status in ('opt_in', 'input', 'revealed', 'done', 'cancelled')),
  roster uuid[] not null,                 -- frozen when the round starts
  content jsonb not null default '{}'::jsonb, -- what members may see
  secret jsonb not null default '{}'::jsonb,  -- never projected (e.g. the willing pool)
  result jsonb,                           -- aggregate after the reveal
  created_at timestamptz not null default now()
);
create index if not exists rounds_room on tc_private.rounds (room_id);

-- Private inputs: own answer only, deleted at the reveal or cancel.
create table if not exists tc_private.round_inputs (
  round_id uuid not null references tc_private.rounds (id) on delete cascade,
  member_id uuid not null references tc_private.room_members (id) on delete cascade,
  value jsonb not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (round_id, member_id)
);

-- Idempotent retries. Stores no command payload.
create table if not exists tc_private.processed_commands (
  room_id uuid not null references tc_private.rooms (id) on delete cascade,
  member_id uuid not null,
  command_id uuid not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (room_id, member_id, command_id)
);
create index if not exists processed_commands_member on tc_private.processed_commands (member_id, created_at);

create table if not exists tc_private.rate_events (
  user_id uuid not null,
  kind text not null,
  at timestamptz not null default now()
);
create index if not exists rate_events_lookup on tc_private.rate_events (user_id, kind, at);

-- Defence in depth: RLS on with no policies, and no table privileges for the
-- API roles. Only the owner (and the functions it owns) can touch these rows.
do $$
declare
  t text;
begin
  for t in select tablename from pg_tables where schemaname = 'tc_private' loop
    execute format('alter table tc_private.%I enable row level security', t);
    execute format('revoke all on table tc_private.%I from public, anon, authenticated', t);
  end loop;
end
$$;
