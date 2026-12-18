-- Talking Cards V1 · 3/6 · Game state and commands
--
-- Four functions are callable by signed-in guests (role "authenticated"):
--   tc_create_room, tc_join_room, tc_get_snapshot, tc_command.
-- They are SECURITY DEFINER with an empty search_path, fully qualify every
-- reference, derive the caller from auth.uid(), and check membership, room
-- expiry, phase and version themselves. Clients never send identities,
-- random choices, results or consent for anyone but themselves.
--
-- Concurrency: every room command locks the room row (SELECT … FOR UPDATE), so
-- two simultaneous draws cannot both consume a card. Commands that change the
-- centre of the table must carry the room version they were based on; a stale
-- one gets "conflict" plus the latest snapshot. Round inputs from different
-- people never conflict (one row per person per round).

-- ======================================================================
-- Small helpers (internal: not executable by API roles)
-- ======================================================================

create or replace function tc_private.err(p_code text, p_snapshot jsonb default null)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
           when p_snapshot is null then jsonb_build_object('ok', false, 'code', p_code)
           else jsonb_build_object('ok', false, 'code', p_code, 'snapshot', p_snapshot) end;
$$;

create or replace function tc_private.note(p_text text)
returns jsonb
language sql
volatile
set search_path = ''
as $$
  select jsonb_build_object('id', gen_random_uuid(), 'text', p_text);
$$;

create or replace function tc_private.to_int(p_value text)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p_value::integer;
exception when others then
  return null;
end
$$;

create or replace function tc_private.to_uuid(p_value text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p_value::uuid;
exception when others then
  return null;
end
$$;

-- Display names: trimmed, whitespace collapsed, 1–24 characters, no control or
-- invisible formatting characters. Mirrors cleanName() in src/domain/rules.ts.
create or replace function tc_private.clean_name(p_name text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_name text;
begin
  v_name := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  if v_name = '' or char_length(v_name) > 24 then
    return null;
  end if;
  if v_name ~ '[[:cntrl:]]' or v_name ~ '[\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]' then
    return null;
  end if;
  return v_name;
end
$$;

-- Playfulness weights by disruption. Mirrors PLAYFULNESS_WEIGHTS in src/domain/rules.ts.
create or replace function tc_private.weight(p_playfulness text, p_disruption smallint)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_playfulness
           when 'gentle' then (array[3, 1, 0])[p_disruption::integer]
           when 'experimental' then (array[1, 2, 4])[p_disruption::integer]
           else (array[1, 1, 1])[p_disruption::integer] end;
$$;

-- Twelve stable seats; mirrors SEAT_ORDER in src/domain/rules.ts.
create or replace function tc_private.free_seat(p_room uuid, p_prefer smallint)
returns smallint
language sql
stable
set search_path = ''
as $$
  select s.seat
    from (
      select p_prefer as seat, 0::bigint as ord where p_prefer is not null
      union all
      select t.seat, t.ord
        from unnest(array[0, 6, 3, 9, 1, 7, 4, 10, 2, 8, 5, 11]::smallint[]) with ordinality as t(seat, ord)
    ) s
   where not exists (
     select 1 from tc_private.room_members m
      where m.room_id = p_room and m.status = 'active' and m.seat = s.seat)
   order by s.ord
   limit 1;
$$;

create or replace function tc_private.free_tone(p_room uuid, p_prefer integer)
returns smallint
language sql
stable
set search_path = ''
as $$
  select coalesce(
    case when p_prefer between 0 and 11 then p_prefer::smallint end,
    (select g.t::smallint
       from generate_series(0, 11) as g(t)
      where not exists (
        select 1 from tc_private.room_members m
         where m.room_id = p_room and m.status = 'active' and m.tone = g.t)
      order by g.t
      limit 1),
    0::smallint);
$$;

-- New high-entropy invite (244 random bits from two v4 UUIDs, base64url).
-- Only its SHA-256 is stored. Older links for the room stop working.
create or replace function tc_private.new_invite(p_room uuid, p_expires timestamptz)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_token text;
begin
  v_token := translate(
    encode(decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex'), 'base64'),
    '+/=', '-_');
  update tc_private.room_invites set revoked_at = now() where room_id = p_room and revoked_at is null;
  insert into tc_private.room_invites (room_id, token_hash, expires_at)
  values (p_room, sha256(convert_to(v_token, 'UTF8')), p_expires);
  return v_token;
end
$$;

-- Database-originated notification on the room's private channel. It carries
-- only the new version; clients then fetch their own snapshot. Best effort:
-- clients also re-read the snapshot on a timer, so a failed send is harmless.
create or replace function tc_private.notify(p_room uuid, p_version bigint, p_epoch integer)
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('version', p_version),
    'changed',
    'tc:' || p_room::text || ':' || p_epoch::text,
    true);
exception when others then
  null;
end
$$;

-- ======================================================================
-- Selection (server-authoritative randomness)
-- ======================================================================

-- Weighted random choice by exponential race: smallest Exp(1)/weight wins,
-- so each eligible card wins with probability weight / total weight.
create or replace function tc_private.pick_card(
  p_decks text[], p_max_depth smallint, p_depth smallint, p_playfulness text, p_used text[])
returns text
language sql
volatile
set search_path = ''
as $$
  select c.id
    from tc_private.cards c
   where c.deck = any (p_decks)
     and c.depth <= least(p_depth, coalesce(p_max_depth, 3::smallint))
     and tc_private.weight(p_playfulness, c.disruption) > 0
     and not (c.id = any (p_used))
   order by -ln(1.0 - random()) / tc_private.weight(p_playfulness, c.disruption)
   limit 1;
$$;

-- Three face-down curiosity cards from different decks where possible. Only
-- cards flagged curiosity (never depth 3, never The Unspoken) qualify.
create or replace function tc_private.pick_trio(p_depth smallint, p_playfulness text, p_used text[])
returns text[]
language sql
volatile
set search_path = ''
as $$
  with eligible as materialized (
    select c.id, c.deck, -ln(1.0 - random()) / tc_private.weight(p_playfulness, c.disruption) as k
      from tc_private.cards c
     where c.curiosity
       and c.depth <= p_depth
       and tc_private.weight(p_playfulness, c.disruption) > 0
       and not (c.id = any (p_used))
  ),
  firsts as (
    select distinct on (e.deck) e.id, e.k from eligible e order by e.deck, e.k
  ),
  ranked as (
    select f.id, f.k, 0 as tier from firsts f
    union all
    select e.id, e.k, 1 as tier from eligible e where e.id not in (select f2.id from firsts f2)
  )
  select array_agg(t.id order by t.tier, t.k)
    from (select r2.id, r2.k, r2.tier from ranked r2 order by r2.tier, r2.k limit 3) t;
$$;

-- A random pair from the given people, avoiding earlier pairings when possible
-- and the most recent one above all. Never based on profile or popularity.
create or replace function tc_private.pick_pair(p_ids uuid[], p_history text[])
returns uuid[]
language sql
volatile
set search_path = ''
as $$
  with ids as (
    select distinct u.id from unnest(p_ids) as u(id)
  ),
  pairs as (
    select a.id as a, b.id as b, a.id::text || '|' || b.id::text as k
      from ids a
      join ids b on a.id < b.id
  ),
  best as (
    select p.a, p.b
      from pairs p
     order by (p.k = any (coalesce(p_history, '{}'::text[]))),
              (p.k = coalesce(p_history[cardinality(p_history)], '')),
              random()
     limit 1
  )
  select case when random() < 0.5 then array[best.a, best.b] else array[best.b, best.a] end
    from best;
$$;

-- ======================================================================
-- Projection: what one member may see
-- ======================================================================

create or replace function tc_private.deck_counts(p_depth smallint, p_playfulness text, p_used text[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(d.deck, jsonb_build_object('total', d.total, 'left', d.remaining)), '{}'::jsonb)
    from (
      select c.deck,
             count(*) filter (where c.depth <= p_depth and tc_private.weight(p_playfulness, c.disruption) > 0) as total,
             count(*) filter (where c.depth <= p_depth and tc_private.weight(p_playfulness, c.disruption) > 0
                                and not (c.id = any (p_used))) as remaining
        from tc_private.cards c
       group by c.deck
    ) d;
$$;

-- A play round as one member sees it: counts, their own input, and (after the
-- reveal) the unnamed aggregate. Never anyone else's private answer.
create or replace function tc_private.round_view(p_round uuid, p_me uuid, p_active uuid[])
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_rd tc_private.rounds;
  v_roster uuid[];
  v_done integer;
  v_mine jsonb;
  v_in boolean;
  v_options jsonb;
begin
  select * into v_rd from tc_private.rounds x where x.id = p_round;
  if not found or v_rd.status not in ('opt_in', 'input', 'revealed') or v_rd.kind not in ('mind', 'curiosity', 'pair') then
    return null;
  end if;
  v_in := p_me = any (v_rd.roster);
  -- Only people still at the table count towards "ready".
  v_roster := array(select x from unnest(v_rd.roster) as x where x = any (p_active));
  select count(*) into v_done
    from tc_private.round_inputs i
   where i.round_id = v_rd.id and i.member_id = any (v_roster);
  select i.value into v_mine
    from tc_private.round_inputs i
   where i.round_id = v_rd.id and i.member_id = p_me;

  if v_rd.kind = 'mind' then
    return jsonb_build_object(
      'id', v_rd.id,
      'kind', 'mind',
      'status', case when v_rd.status = 'revealed' then 'revealed' else 'input' end,
      'itemId', v_rd.content ->> 'item',
      'rosterCount', cardinality(v_roster),
      'doneCount', v_done,
      'inRoster', v_in,
      'mine', case
                when not v_in or v_rd.status = 'revealed' then null
                when v_mine is null then jsonb_build_object('status', 'pending', 'choice', null, 'share', true)
                when v_mine ->> 'choice' is null then jsonb_build_object('status', 'passed', 'choice', null, 'share', false)
                else jsonb_build_object('status', 'answered', 'choice', v_mine ->> 'choice',
                                        'share', coalesce(v_mine ->> 'share' = 'true', false))
              end,
      'result', case when v_rd.status = 'revealed' then v_rd.result end);
  end if;

  if v_rd.kind = 'curiosity' then
    -- Live positions are public by design; curiosity cards are never sensitive.
    select coalesce(jsonb_agg(jsonb_build_object(
             'cardId', o.card,
             'votes', coalesce((select jsonb_agg(i.member_id order by i.updated_at)
                                  from tc_private.round_inputs i
                                 where i.round_id = v_rd.id
                                   and i.member_id = any (p_active)
                                   and i.value ->> 'index' = (o.idx - 1)::text), '[]'::jsonb))
           order by o.idx), '[]'::jsonb)
      into v_options
      from jsonb_array_elements_text(v_rd.content -> 'options') with ordinality as o(card, idx);
    return jsonb_build_object(
      'id', v_rd.id,
      'kind', 'curiosity',
      'status', 'input',
      'options', v_options,
      'inRoster', v_in,
      'myChoice', case when v_mine is null then null else tc_private.to_int(v_mine ->> 'index') end);
  end if;

  return jsonb_build_object(
    'id', v_rd.id,
    'kind', 'pair',
    'status', case when v_rd.status = 'revealed' then 'revealed' else 'opt_in' end,
    'inviteId', v_rd.content ->> 'invite',
    'rosterCount', cardinality(v_roster),
    -- How many have answered, never how many said yes: in a small group a
    -- "willing" count would reveal who declined.
    'doneCount', v_done,
    'inRoster', v_in,
    'mine', case
              when not v_in then null
              when v_mine is null then 'pending'
              when v_mine ->> 'willing' = 'true' then 'willing'
              else 'not-now'
            end,
    'pair', v_rd.content -> 'pair',
    'lighter', coalesce(v_rd.content ->> 'lighter' = 'true', false));
end
$$;

-- A private group check as one member sees it: counts and whether they have
-- answered. Never who said what.
create or replace function tc_private.vote_view(p_vote uuid, p_me uuid, p_active uuid[])
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_vt tc_private.rounds;
  v_roster uuid[];
begin
  select * into v_vt from tc_private.rounds x where x.id = p_vote;
  if not found or v_vt.status <> 'input' or v_vt.kind not in ('depth', 'end') then
    return null;
  end if;
  v_roster := array(select x from unnest(v_vt.roster) as x where x = any (p_active));
  return jsonb_build_object(
    'id', v_vt.id,
    'kind', v_vt.kind,
    'target', tc_private.to_int(v_vt.content ->> 'target'),
    'rosterCount', cardinality(v_roster),
    'doneCount', (select count(*) from tc_private.round_inputs i
                   where i.round_id = v_vt.id and i.member_id = any (v_roster)),
    'inRoster', p_me = any (v_vt.roster),
    'mine', case
              when not (p_me = any (v_vt.roster)) then null
              when exists (select 1 from tc_private.round_inputs i where i.round_id = v_vt.id and i.member_id = p_me)
                then 'answered'
              else 'pending'
            end);
end
$$;

-- Turn order follows the seats around the table: the next active member after
-- p_after's seat, wrapping round. p_after may have left (their seat still counts).
create or replace function tc_private.next_turn(p_room uuid, p_after uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  with me as (
    select coalesce((select m.seat from tc_private.room_members m where m.id = p_after), -1) as seat
  )
  select m.id
    from tc_private.room_members m, me
   where m.room_id = p_room and m.status = 'active'
   order by (m.seat <= me.seat), m.seat
   limit 1;
$$;

-- The whole safe snapshot for one member, or null if they are not an active
-- member of an open room. Shape: RoomSnapshot in src/domain/snapshot.ts.
create or replace function tc_private.snapshot(p_room uuid, p_uid uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_room tc_private.rooms;
  v_me tc_private.room_members;
  v_members jsonb;
  v_active uuid[];
  v_center jsonb;
  v_round jsonb;
  v_vote jsonb;
begin
  select * into v_room from tc_private.rooms rm where rm.id = p_room;
  if not found or v_room.status <> 'open' or v_room.expires_at <= now() then
    return null;
  end if;
  select * into v_me
    from tc_private.room_members m
   where m.room_id = p_room and m.user_id = p_uid and m.status = 'active';
  if not found then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id,
           'name', m.display_name,
           'tone', m.tone,
           'seat', m.seat,
           'isHost', m.id is not distinct from v_room.host_member,
           'isMe', m.id = v_me.id) order by m.joined_at, m.seat), '[]'::jsonb),
         coalesce(array_agg(m.id), '{}'::uuid[])
    into v_members, v_active
    from tc_private.room_members m
   where m.room_id = p_room and m.status = 'active';

  if v_room.current_round is not null then
    v_round := tc_private.round_view(v_room.current_round, v_me.id, v_active);
  end if;
  if v_room.current_vote is not null then
    v_vote := tc_private.vote_view(v_room.current_vote, v_me.id, v_active);
  end if;

  v_center := case
    when v_room.center = 'card' and v_room.current_card is not null then jsonb_build_object(
      'kind', 'card',
      'cardId', v_room.current_card,
      'note', v_room.card_note,
      'others', to_jsonb(array(select x from unnest(v_room.card_others) as x where not (x = any (v_room.used_cards)))),
      'choices', v_room.card_choices,
      'drawnBy', case when v_room.card_by = any (v_active) then v_room.card_by end)
    when v_room.center = 'round' and v_round is not null then jsonb_build_object('kind', 'round')
    when v_room.center = 'closing' then jsonb_build_object('kind', 'closing')
    else jsonb_build_object('kind', 'idle') end;

  return jsonb_build_object(
    'transport', 'online',
    'roomId', v_room.id,
    'version', v_room.version,
    'seq', v_room.seq,
    'mode', v_room.mode,
    'stage', v_room.stage,
    'sessionLength', v_room.session_length,
    'playfulness', v_room.playfulness,
    'depthCap', v_room.depth_cap,
    'locked', v_room.locked,
    'expiresAt', v_room.expires_at,
    'channel', 'tc:' || v_room.id::text || ':' || v_room.topic_epoch::text,
    'members', v_members,
    'me', jsonb_build_object('memberId', v_me.id, 'isHost', v_me.id is not distinct from v_room.host_member),
    'center', v_center,
    'round', v_round,
    'vote', v_vote,
    'decks', tc_private.deck_counts(v_room.depth_cap, v_room.playfulness, v_room.used_cards),
    'notice', v_room.notice,
    'turns', v_room.turns,
    'turnMember', case when v_room.turns and v_room.turn_member = any (v_active) then v_room.turn_member end);
end
$$;

-- ======================================================================
-- Round and vote transitions
-- ======================================================================

create or replace function tc_private.end_round(p_room uuid, p_round uuid, p_notice text)
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  update tc_private.rounds set status = 'cancelled' where id = p_round and status in ('opt_in', 'input', 'revealed');
  delete from tc_private.round_inputs where round_id = p_round;
  update tc_private.rooms
     set current_round = null,
         center = 'idle',
         seq = seq + 1,
         notice = case when p_notice is null then notice else tc_private.note(p_notice) end
   where id = p_room and current_round = p_round;
end
$$;

create or replace function tc_private.cancel_vote(p_room uuid, p_notice text)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_vote uuid;
begin
  select rm.current_vote into v_vote from tc_private.rooms rm where rm.id = p_room;
  if v_vote is null then
    return;
  end if;
  update tc_private.rounds set status = 'cancelled' where id = v_vote and status = 'input';
  delete from tc_private.round_inputs where round_id = v_vote;
  update tc_private.rooms
     set current_vote = null,
         notice = case when p_notice is null then notice else tc_private.note(p_notice) end
   where id = p_room;
end
$$;

-- Mind reading reveal: an unnamed aggregate of the answers people chose to
-- include. The individual answers are deleted in the same transaction.
create or replace function tc_private.reveal_mind(p_round uuid)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_item text;
  v_counts jsonb;
  v_shared integer;
begin
  select x.content ->> 'item' into v_item from tc_private.rounds x where x.id = p_round and x.status = 'input';
  if not found then
    return;
  end if;
  select coalesce(jsonb_object_agg(o.opt, (
           select count(*)
             from tc_private.round_inputs i
            where i.round_id = p_round and i.value ->> 'choice' = o.opt and i.value ->> 'share' = 'true')), '{}'::jsonb)
    into v_counts
    from tc_private.mind_items mi
   cross join lateral unnest(mi.options) as o(opt)
   where mi.id = v_item;
  select count(*) into v_shared
    from tc_private.round_inputs i
   where i.round_id = p_round and i.value ->> 'choice' is not null and i.value ->> 'share' = 'true';
  update tc_private.rounds
     set status = 'revealed',
         result = jsonb_build_object('counts', v_counts, 'shared', v_shared)
   where id = p_round;
  delete from tc_private.round_inputs where round_id = p_round;
end
$$;

-- Draw a pair from the willing pool and pick a pair invitation.
create or replace function tc_private.draw_pair(p_room uuid, p_round uuid, p_pool uuid[])
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_history text[];
  v_used text[];
  v_pair uuid[];
  v_invite text;
begin
  select rm.pair_history, rm.used_pairs into v_history, v_used from tc_private.rooms rm where rm.id = p_room;
  v_pair := tc_private.pick_pair(p_pool, v_history);
  if v_pair is null or cardinality(v_pair) < 2 then
    return false;
  end if;
  select pi.id into v_invite
    from tc_private.pair_invites pi
   order by (pi.id = any (v_used)), random()
   limit 1;
  update tc_private.rounds
     set status = 'revealed',
         content = jsonb_build_object('pair', to_jsonb(v_pair), 'invite', v_invite, 'lighter', false),
         secret = jsonb_build_object('willing', to_jsonb(p_pool))
   where id = p_round;
  delete from tc_private.round_inputs where round_id = p_round;
  update tc_private.rooms
     set pair_history = pair_history || (least(v_pair[1], v_pair[2])::text || '|' || greatest(v_pair[1], v_pair[2])::text),
         used_pairs = case when cardinality(used_pairs) >= 7 then array[v_invite] else used_pairs || v_invite end,
         seq = seq + 1
   where id = p_room;
  return true;
end
$$;

-- Finish a round once everyone still at the table (from its frozen roster) has
-- answered or passed. Curiosity rounds only end when someone opens the card.
create or replace function tc_private.maybe_finish_round(p_room uuid)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_round uuid;
  v_rd tc_private.rounds;
  v_roster uuid[];
  v_done integer;
  v_willing uuid[];
begin
  select rm.current_round into v_round from tc_private.rooms rm where rm.id = p_room;
  if v_round is null then
    return;
  end if;
  select * into v_rd from tc_private.rounds x where x.id = v_round;
  if not found or v_rd.status not in ('opt_in', 'input') or v_rd.kind = 'curiosity' then
    return;
  end if;
  v_roster := array(
    select m.id from tc_private.room_members m
     where m.room_id = p_room and m.status = 'active' and m.id = any (v_rd.roster));
  select count(*) into v_done
    from tc_private.round_inputs i
   where i.round_id = v_rd.id and i.member_id = any (v_roster);
  if v_done < cardinality(v_roster) then
    return;
  end if;
  if v_rd.kind = 'mind' then
    perform tc_private.reveal_mind(v_rd.id);
  elsif v_rd.kind = 'pair' then
    v_willing := array(
      select i.member_id from tc_private.round_inputs i
       where i.round_id = v_rd.id and i.member_id = any (v_roster) and i.value ->> 'willing' = 'true');
    if cardinality(v_willing) >= 2 then
      perform tc_private.draw_pair(p_room, v_rd.id, v_willing);
    else
      perform tc_private.end_round(p_room, v_rd.id, 'Not enough people were up for a pair this time.');
    end if;
  end if;
end
$$;

-- Resolve a private group check once everyone still at the table has answered.
-- Only the outcome is shared. Returns true if the room was closed (end vote).
create or replace function tc_private.maybe_finish_vote(p_room uuid)
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_room tc_private.rooms;
  v_vt tc_private.rounds;
  v_roster uuid[];
  v_done integer;
  v_yes integer;
  v_target integer;
begin
  select * into v_room from tc_private.rooms rm where rm.id = p_room;
  if not found or v_room.current_vote is null then
    return false;
  end if;
  select * into v_vt from tc_private.rounds x where x.id = v_room.current_vote;
  if not found or v_vt.status <> 'input' then
    return false;
  end if;
  v_roster := array(
    select m.id from tc_private.room_members m
     where m.room_id = p_room and m.status = 'active' and m.id = any (v_vt.roster));
  select count(*), count(*) filter (where i.value ->> 'agree' = 'true')
    into v_done, v_yes
    from tc_private.round_inputs i
   where i.round_id = v_vt.id and i.member_id = any (v_roster);
  if v_done < cardinality(v_roster) then
    return false;
  end if;

  if v_vt.kind = 'end' and cardinality(v_roster) > 0 and v_yes = cardinality(v_roster) then
    -- Everyone agreed: the table closes and everything in it is deleted.
    perform tc_private.notify(p_room, v_room.version + 1, v_room.topic_epoch);
    delete from tc_private.rooms where id = p_room;
    return true;
  end if;

  update tc_private.rounds set status = 'done' where id = v_vt.id;
  delete from tc_private.round_inputs where round_id = v_vt.id;

  if v_vt.kind = 'depth' and cardinality(v_roster) > 0 and v_yes = cardinality(v_roster) then
    v_target := coalesce(tc_private.to_int(v_vt.content ->> 'target'), v_room.depth_cap);
    update tc_private.rooms
       set depth_cap = v_target,
           current_vote = null,
           notice = tc_private.note('Everyone said yes. Depth is now “' ||
                      case v_target when 3 then 'Open to depth' when 2 then 'A little deeper' else 'Keep it light' end || '”.')
     where id = p_room;
  elsif v_vt.kind = 'depth' then
    update tc_private.rooms
       set current_vote = null,
           notice = tc_private.note('Not everyone wanted to go deeper today. Depth stays where it is.')
     where id = p_room;
  else
    update tc_private.rooms
       set current_vote = null,
           notice = tc_private.note('The table stays open. Anyone can still leave whenever they like.')
     where id = p_room;
  end if;
  return false;
end
$$;

-- After someone leaves or is removed: a revealed pair that included them is
-- set aside, and rounds or votes that were only waiting for them can finish.
create or replace function tc_private.after_departure(p_room uuid, p_member uuid)
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_rd tc_private.rounds;
begin
  select x.* into v_rd
    from tc_private.rooms rm
    join tc_private.rounds x on x.id = rm.current_round
   where rm.id = p_room;
  if found and v_rd.kind = 'pair' and v_rd.status = 'revealed'
     and p_member::text in (select jsonb_array_elements_text(v_rd.content -> 'pair')) then
    perform tc_private.end_round(p_room, v_rd.id, null);
  end if;
  perform tc_private.maybe_finish_round(p_room);
  return tc_private.maybe_finish_vote(p_room);
end
$$;

-- ======================================================================
-- Public API (the only functions guests can call)
-- ======================================================================

create or replace function public.tc_create_room(p_name text, p_tone integer default null, p_settings jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := tc_private.clean_name(p_name);
  v_settings jsonb := coalesce(p_settings, '{}'::jsonb);
  v_mode text;
  v_play text;
  v_depth integer;
  v_length integer;
  v_room tc_private.rooms;
  v_member uuid;
  v_token text;
begin
  if v_uid is null then
    return tc_private.err('not_authenticated');
  end if;
  if v_name is null then
    return tc_private.err('name_invalid');
  end if;
  if (select count(*) from tc_private.rate_events e
       where e.user_id = v_uid and e.kind = 'create' and e.at > now() - interval '1 hour') >= 10 then
    return tc_private.err('rate_limited');
  end if;

  v_mode := case when v_settings ->> 'mode' in ('free-play', 'journey') then v_settings ->> 'mode' else 'free-play' end;
  v_play := case when v_settings ->> 'playfulness' in ('gentle', 'mixed', 'experimental') then v_settings ->> 'playfulness' else 'mixed' end;
  -- A new table starts at depth 1 or 2. Depth 3 needs everyone's private yes.
  v_depth := case when tc_private.to_int(v_settings ->> 'depth') = 1 then 1 else 2 end;
  v_length := case when tc_private.to_int(v_settings ->> 'sessionLength') in (15, 30, 60)
                   then tc_private.to_int(v_settings ->> 'sessionLength') else 30 end;

  insert into tc_private.rate_events (user_id, kind) values (v_uid, 'create');
  insert into tc_private.rooms (created_by, mode, playfulness, depth_cap, session_length, turns)
  values (v_uid, v_mode, v_play, v_depth, v_length, coalesce(v_settings ->> 'turns', 'true') <> 'false')
  returning * into v_room;
  insert into tc_private.room_members (room_id, user_id, display_name, tone, seat)
  values (v_room.id, v_uid, v_name, tc_private.free_tone(v_room.id, p_tone), 0)
  returning id into v_member;
  update tc_private.rooms set host_member = v_member, turn_member = v_member where id = v_room.id;
  v_token := tc_private.new_invite(v_room.id, v_room.expires_at);

  return jsonb_build_object(
    'ok', true,
    'roomId', v_room.id,
    'inviteToken', v_token,
    'snapshot', tc_private.snapshot(v_room.id, v_uid));
end
$$;

create or replace function public.tc_join_room(p_token text, p_name text, p_tone integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := tc_private.clean_name(p_name);
  v_invite tc_private.room_invites;
  v_room tc_private.rooms;
  v_member tc_private.room_members;
  v_seat smallint;
  v_count integer;
begin
  if v_uid is null then
    return tc_private.err('not_authenticated');
  end if;
  if (select count(*) from tc_private.rate_events e
       where e.user_id = v_uid and e.kind = 'join_fail' and e.at > now() - interval '10 minutes') >= 20 then
    return tc_private.err('rate_limited');
  end if;

  select * into v_invite
    from tc_private.room_invites inv
   where char_length(coalesce(p_token, '')) between 20 and 64
     and inv.token_hash = sha256(convert_to(p_token, 'UTF8'))
     and inv.revoked_at is null
     and inv.expires_at > now();
  if not found then
    insert into tc_private.rate_events (user_id, kind) values (v_uid, 'join_fail');
    return tc_private.err('invite_invalid');
  end if;

  -- One join at a time per room: seats and the 12-person limit stay consistent.
  select * into v_room from tc_private.rooms rm where rm.id = v_invite.room_id for update;
  if not found or v_room.status <> 'open' or v_room.expires_at <= now() then
    insert into tc_private.rate_events (user_id, kind) values (v_uid, 'join_fail');
    return tc_private.err('invite_invalid');
  end if;

  select * into v_member from tc_private.room_members m where m.room_id = v_room.id and m.user_id = v_uid;
  if v_member.id is not null and v_member.status = 'active' then
    -- Same guest again (another tab, a retry): same seat, nothing changes.
    return jsonb_build_object('ok', true, 'roomId', v_room.id, 'snapshot', tc_private.snapshot(v_room.id, v_uid));
  end if;
  if v_member.id is not null and v_member.status = 'removed' then
    return tc_private.err('removed');
  end if;
  if v_room.locked then
    return tc_private.err('room_locked');
  end if;
  if v_name is null then
    return tc_private.err('name_invalid');
  end if;
  if exists (select 1 from tc_private.room_members m
              where m.room_id = v_room.id and m.status = 'active' and lower(m.display_name) = lower(v_name)) then
    return tc_private.err('name_taken');
  end if;
  select count(*) into v_count from tc_private.room_members m where m.room_id = v_room.id and m.status = 'active';
  if v_count >= 12 then
    return tc_private.err('room_full');
  end if;

  v_seat := tc_private.free_seat(v_room.id, v_member.seat);
  if v_member.id is not null then
    update tc_private.room_members
       set status = 'active', left_at = null, display_name = v_name, seat = v_seat,
           tone = tc_private.free_tone(v_room.id, coalesce(p_tone, v_member.tone::integer))
     where id = v_member.id;
  else
    insert into tc_private.room_members (room_id, user_id, display_name, tone, seat)
    values (v_room.id, v_uid, v_name, tc_private.free_tone(v_room.id, p_tone), v_seat)
    returning * into v_member;
  end if;

  -- An open group check did not include the newcomer: set it aside.
  perform tc_private.cancel_vote(v_room.id, 'Someone new arrived, so the open question was set aside.');
  -- A newcomer was not part of an earlier yes to sensitive cards.
  update tc_private.rooms
     set depth_cap = least(depth_cap, 2::smallint),
         host_member = coalesce(host_member, v_member.id),
         notice = case when depth_cap = 3
                       then tc_private.note('Someone new arrived, so depth is back to “A little deeper” until everyone agrees again.')
                       else notice end,
         version = version + 1
   where id = v_room.id
  returning * into v_room;
  perform tc_private.notify(v_room.id, v_room.version, v_room.topic_epoch);

  return jsonb_build_object('ok', true, 'roomId', v_room.id, 'snapshot', tc_private.snapshot(v_room.id, v_uid));
end
$$;

create or replace function public.tc_get_snapshot(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_snapshot jsonb;
begin
  if v_uid is null then
    return tc_private.err('not_authenticated');
  end if;
  v_snapshot := tc_private.snapshot(p_room_id, v_uid);
  -- Same answer for "no such room", "closed", "expired" and "not yours".
  if v_snapshot is null then
    return tc_private.err('not_member');
  end if;
  return jsonb_build_object('ok', true, 'snapshot', v_snapshot);
end
$$;

create or replace function public.tc_command(
  p_room_id uuid,
  p_command text,
  p_args jsonb default '{}'::jsonb,
  p_command_id uuid default null,
  p_expected_version bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_args jsonb := coalesce(p_args, '{}'::jsonb);
  v_room tc_private.rooms;
  v_me tc_private.room_members;
  v_round tc_private.rounds;
  v_new tc_private.rounds;
  v_open_round boolean := false;
  v_active uuid[];
  v_result jsonb := jsonb_build_object('ok', true);
  v_prev jsonb;
  v_left boolean := false;
  v_kind text;
  v_card text;
  v_choice text;
  v_item text;
  v_decks text[];
  v_max smallint;
  v_trio text[];
  v_cards text[];
  v_counts bigint[];
  v_index integer;
  v_pool uuid[];
  v_target uuid;
  v_token text;
  v_n integer;
  v_turn uuid;
  v_dealer boolean;
begin
  if v_uid is null then
    return tc_private.err('not_authenticated');
  end if;
  if p_command is null or char_length(p_command) > 32 or pg_column_size(v_args) > 2048 then
    return tc_private.err('invalid');
  end if;

  select * into v_room from tc_private.rooms rm where rm.id = p_room_id for update;
  if not found or v_room.status <> 'open' or v_room.expires_at <= now() then
    return tc_private.err('not_member');
  end if;
  select * into v_me
    from tc_private.room_members m
   where m.room_id = v_room.id and m.user_id = v_uid and m.status = 'active';
  if not found then
    return tc_private.err('not_member');
  end if;

  -- Idempotent retries: a repeated command id returns the first result.
  if p_command_id is not null then
    select pc.result into v_prev
      from tc_private.processed_commands pc
     where pc.room_id = v_room.id and pc.member_id = v_me.id and pc.command_id = p_command_id;
    if found then
      return v_prev || jsonb_build_object('replayed', true, 'snapshot', tc_private.snapshot(v_room.id, v_uid));
    end if;
    if (select count(*) from tc_private.processed_commands pc
         where pc.member_id = v_me.id and pc.created_at > now() - interval '1 minute') >= 90 then
      return tc_private.err('rate_limited');
    end if;
  end if;

  -- What lands in the centre must be based on the latest state.
  if p_command in ('draw', 'skip', 'clear', 'open_card', 'set_stage', 'wrap_up',
                   'start_round', 'close_round', 'cancel_round', 'pair_redraw')
     and p_expected_version is distinct from v_room.version then
    return tc_private.err('conflict', tc_private.snapshot(v_room.id, v_uid));
  end if;

  v_active := array(select m.id from tc_private.room_members m where m.room_id = v_room.id and m.status = 'active');
  -- Take turns: whose turn it is to deal. Null when turns are off, or when the
  -- holder has gone (then whoever deals next takes the turn).
  v_turn := case when v_room.turns and v_room.turn_member = any (v_active) then v_room.turn_member end;
  if v_room.current_round is not null then
    select * into v_round from tc_private.rounds x where x.id = v_room.current_round;
    v_open_round := found and v_round.status in ('opt_in', 'input');
  end if;

  case p_command

  -- ------------------------------------------------------------ cards
  when 'draw' then
    if v_open_round then
      return tc_private.err('round_active', tc_private.snapshot(v_room.id, v_uid));
    end if;
    if cardinality(v_active) < 2 then
      return tc_private.err('need_two');
    end if;
    if v_turn is not null and v_turn <> v_me.id then
      return tc_private.err('not_your_turn', tc_private.snapshot(v_room.id, v_uid));
    end if;
    if v_args ->> 'stage' = 'true' then
      select s.decks, s.max_depth into v_decks, v_max from tc_private.stages s where s.id = v_room.stage;
      if coalesce(cardinality(v_decks), 0) = 0 then
        -- The Closing stage has no deck: it shows the closing invitation.
        update tc_private.rooms set center = 'closing', current_round = null, seq = seq + 1 where id = v_room.id;
        v_decks := null;
      end if;
    else
      v_decks := array[v_args ->> 'deck'];
      if not exists (select 1 from tc_private.cards c where c.deck = v_decks[1]) then
        return tc_private.err('invalid');
      end if;
    end if;
    if v_decks is not null then
      v_card := tc_private.pick_card(v_decks, v_max, v_room.depth_cap, v_room.playfulness, v_room.used_cards);
      if v_card is null then
        return tc_private.err('deck_empty');
      end if;
      update tc_private.rooms
         set center = 'card', current_card = v_card, card_note = null,
             card_pool = jsonb_build_object('decks', to_jsonb(v_decks), 'maxDepth', v_max),
             card_others = '{}', card_choices = null, current_round = null,
             used_cards = used_cards || v_card, seq = seq + 1
       where id = v_room.id;
    end if;
    -- The dealer may run their card's follow-up; the turn moves to the next seat.
    update tc_private.rooms
       set card_by = v_me.id,
           turn_member = case when turns then tc_private.next_turn(id, v_me.id) else turn_member end
     where id = v_room.id;

  when 'skip' then
    -- Non-disclosing: nothing records who asked.
    if v_room.center <> 'card' or v_room.card_pool is null then
      return tc_private.err('no_card');
    end if;
    v_decks := array(select jsonb_array_elements_text(v_room.card_pool -> 'decks'));
    v_max := tc_private.to_int(v_room.card_pool ->> 'maxDepth');
    v_card := tc_private.pick_card(v_decks, v_max, v_room.depth_cap, v_room.playfulness, v_room.used_cards);
    if v_card is null then
      update tc_private.rooms
         set center = 'idle', current_card = null, card_note = null, card_others = '{}', card_choices = null,
             seq = seq + 1, notice = tc_private.note('Let''s try something else. Choose any deck.')
       where id = v_room.id;
    else
      update tc_private.rooms
         set current_card = v_card, card_note = 'Let''s try something else.', card_others = '{}', card_choices = null,
             used_cards = used_cards || v_card, seq = seq + 1
       where id = v_room.id;
    end if;

  when 'clear' then
    if v_open_round then
      return tc_private.err('round_active', tc_private.snapshot(v_room.id, v_uid));
    end if;
    update tc_private.rooms
       set center = 'idle', current_card = null, card_note = null, card_others = '{}', card_choices = null,
           current_round = null, seq = seq + 1
     where id = v_room.id;

  when 'reshuffle' then
    update tc_private.rooms
       set used_cards = array(
             select u from unnest(used_cards) as u
              where not exists (select 1 from tc_private.cards c where c.id = u and c.deck = v_args ->> 'deck'))
     where id = v_room.id;

  when 'open_card' then
    v_card := v_args ->> 'cardId';
    if v_room.center <> 'card' or v_card is null or not (v_card = any (v_room.card_others))
       or v_card = any (v_room.used_cards) then
      return tc_private.err('not_available');
    end if;
    update tc_private.rooms
       set current_card = v_card, card_note = null,
           card_pool = jsonb_build_object('decks', jsonb_build_array((select c.deck from tc_private.cards c where c.id = v_card))),
           card_others = array_remove(card_others, v_card),
           used_cards = used_cards || v_card, seq = seq + 1
     where id = v_room.id;

  -- ------------------------------------------------------------ settings
  when 'set_mode' then
    if coalesce(v_args ->> 'mode', '') not in ('free-play', 'journey') then
      return tc_private.err('invalid');
    end if;
    update tc_private.rooms
       set mode = v_args ->> 'mode',
           center = case when center = 'closing' then 'idle' else center end
     where id = v_room.id;

  when 'set_stage' then
    if not exists (select 1 from tc_private.stages s where s.id = v_args ->> 'stage') then
      return tc_private.err('invalid');
    end if;
    if v_args ->> 'stage' = 'closing' and v_open_round then
      return tc_private.err('round_active', tc_private.snapshot(v_room.id, v_uid));
    end if;
    update tc_private.rooms
       set stage = v_args ->> 'stage',
           center = case when v_args ->> 'stage' = 'closing' then 'closing'
                         when center = 'closing' then 'idle'
                         else center end,
           current_round = case when v_args ->> 'stage' = 'closing' then null else current_round end,
           seq = case when v_args ->> 'stage' = 'closing' then seq + 1 else seq end
     where id = v_room.id;

  when 'wrap_up' then
    if v_open_round then
      return tc_private.err('round_active', tc_private.snapshot(v_room.id, v_uid));
    end if;
    update tc_private.rooms
       set center = 'closing', current_round = null, seq = seq + 1,
           stage = case when mode = 'journey' then 'closing' else stage end
     where id = v_room.id;

  when 'set_length' then
    if coalesce(v_args ->> 'length', '') not in ('15', '30', '60') then
      return tc_private.err('invalid');
    end if;
    update tc_private.rooms set session_length = (v_args ->> 'length')::smallint where id = v_room.id;

  when 'set_playfulness' then
    if coalesce(v_args ->> 'playfulness', '') not in ('gentle', 'mixed', 'experimental') then
      return tc_private.err('invalid');
    end if;
    update tc_private.rooms set playfulness = v_args ->> 'playfulness' where id = v_room.id;

  -- ------------------------------------------------------------ depth
  when 'lower_depth' then
    -- Anyone, any time, no reason and no name attached.
    v_n := tc_private.to_int(v_args ->> 'to');
    if v_n is null or v_n < 1 or v_n >= v_room.depth_cap then
      return tc_private.err('not_lower');
    end if;
    update tc_private.rooms set depth_cap = v_n where id = v_room.id;
    if v_room.center = 'card'
       and (select c.depth from tc_private.cards c where c.id = v_room.current_card) > v_n then
      update tc_private.rooms
         set center = 'idle', current_card = null, card_note = null, card_others = '{}', card_choices = null,
             seq = seq + 1, notice = tc_private.note('Let''s try something else.')
       where id = v_room.id;
    end if;
    -- Lowering depth is a boundary: anything deeper leaves the table, including
    -- a revealed Mind Reading result and face-down Curiosity cards.
    if v_room.current_round is not null and v_round.status in ('input', 'revealed') and (
         (v_round.kind = 'mind'
          and (select mi.depth from tc_private.mind_items mi where mi.id = v_round.content ->> 'item') > v_n)
         or (v_round.kind = 'curiosity'
          and exists (select 1 from tc_private.cards c
                       where c.id in (select jsonb_array_elements_text(v_round.content -> 'options'))
                         and c.depth > v_n))) then
      perform tc_private.end_round(v_room.id, v_round.id, 'Let''s try something else.');
    end if;
    if exists (select 1 from tc_private.rounds x
                where x.id = v_room.current_vote and x.kind = 'depth' and x.status = 'input') then
      perform tc_private.cancel_vote(v_room.id, null);
    end if;

  when 'start_vote' then
    if v_room.current_vote is not null
       and exists (select 1 from tc_private.rounds x where x.id = v_room.current_vote and x.status = 'input') then
      return tc_private.err('vote_active', tc_private.snapshot(v_room.id, v_uid));
    end if;
    v_kind := v_args ->> 'kind';
    if v_kind = 'depth' then
      v_n := tc_private.to_int(v_args ->> 'target');
      if v_n is null or v_n <= v_room.depth_cap or v_n > 3 then
        return tc_private.err('not_higher');
      end if;
      insert into tc_private.rounds (room_id, kind, status, roster, content)
      values (v_room.id, 'depth', 'input', v_active, jsonb_build_object('target', v_n))
      returning * into v_new;
    elsif v_kind = 'end' then
      if cardinality(v_active) <= 1 then
        -- Alone at the table: ending it is just closing it.
        perform tc_private.notify(v_room.id, v_room.version + 1, v_room.topic_epoch);
        delete from tc_private.rooms where id = v_room.id;
        return jsonb_build_object('ok', true, 'closed', true);
      end if;
      insert into tc_private.rounds (room_id, kind, status, roster, content)
      values (v_room.id, 'end', 'input', v_active, '{}'::jsonb)
      returning * into v_new;
    else
      return tc_private.err('invalid');
    end if;
    update tc_private.rooms set current_vote = v_new.id where id = v_room.id;

  when 'respond_vote' then
    select * into v_new
      from tc_private.rounds x
     where x.id = tc_private.to_uuid(v_args ->> 'voteId') and x.room_id = v_room.id;
    if not found or v_new.id is distinct from v_room.current_vote or v_new.status <> 'input' then
      return tc_private.err('stale_vote', tc_private.snapshot(v_room.id, v_uid));
    end if;
    if not (v_me.id = any (v_new.roster)) then
      return tc_private.err('not_in_round');
    end if;
    insert into tc_private.round_inputs (round_id, member_id, value)
    values (v_new.id, v_me.id, jsonb_build_object('agree', coalesce(v_args ->> 'agree' = 'true', false)))
    on conflict (round_id, member_id) do update set value = excluded.value, updated_at = clock_timestamp();
    if tc_private.maybe_finish_vote(v_room.id) then
      return jsonb_build_object('ok', true, 'closed', true);
    end if;

  when 'cancel_vote' then
    if v_room.current_vote is null or v_room.current_vote is distinct from tc_private.to_uuid(v_args ->> 'voteId') then
      return tc_private.err('stale_vote', tc_private.snapshot(v_room.id, v_uid));
    end if;
    perform tc_private.cancel_vote(v_room.id, null);

  -- ------------------------------------------------------------ rounds
  when 'start_round' then
    if v_open_round then
      return tc_private.err('round_active', tc_private.snapshot(v_room.id, v_uid));
    end if;
    if cardinality(v_active) < 2 then
      return tc_private.err('need_two');
    end if;
    -- Your turn, or the card in the centre is yours (e.g. "find a willing pair").
    v_dealer := coalesce(v_room.center = 'card' and v_room.card_by = v_me.id, false);
    if v_turn is not null and v_turn <> v_me.id and not v_dealer then
      return tc_private.err('not_your_turn', tc_private.snapshot(v_room.id, v_uid));
    end if;
    v_kind := v_args ->> 'kind';
    if v_kind = 'mind' then
      select mi.id into v_item
        from tc_private.mind_items mi
       where mi.depth <= v_room.depth_cap
       order by (mi.id = any (v_room.used_mind)), random()
       limit 1;
      if v_item is null then
        return tc_private.err('deck_empty');
      end if;
      insert into tc_private.rounds (room_id, kind, status, roster, content)
      values (v_room.id, 'mind', 'input', v_active, jsonb_build_object('item', v_item))
      returning * into v_new;
      update tc_private.rooms
         set current_round = v_new.id, center = 'round', seq = seq + 1,
             used_mind = case when cardinality(used_mind) >= 7 then array[v_item] else used_mind || v_item end
       where id = v_room.id;
    elsif v_kind = 'curiosity' then
      v_trio := tc_private.pick_trio(v_room.depth_cap, v_room.playfulness, v_room.used_cards);
      if coalesce(cardinality(v_trio), 0) < 2 then
        return tc_private.err('deck_empty');
      end if;
      insert into tc_private.rounds (room_id, kind, status, roster, content)
      values (v_room.id, 'curiosity', 'input', v_active, jsonb_build_object('options', to_jsonb(v_trio)))
      returning * into v_new;
      update tc_private.rooms set current_round = v_new.id, center = 'round', seq = seq + 1 where id = v_room.id;
    elsif v_kind = 'pair' then
      insert into tc_private.rounds (room_id, kind, status, roster, content)
      values (v_room.id, 'pair', 'opt_in', v_active, '{}'::jsonb)
      returning * into v_new;
      update tc_private.rooms set current_round = v_new.id, center = 'round', seq = seq + 1 where id = v_room.id;
      if cardinality(v_active) = 2 then
        -- Two people: the pair is already known. Either of you can still pass.
        perform tc_private.draw_pair(v_room.id, v_new.id, v_active);
      end if;
    else
      return tc_private.err('invalid');
    end if;
    if v_room.turns and (v_turn is null or v_turn = v_me.id) then
      update tc_private.rooms set turn_member = tc_private.next_turn(id, v_me.id) where id = v_room.id;
    end if;

  when 'respond' then
    if not v_open_round or v_round.id is distinct from tc_private.to_uuid(v_args ->> 'roundId') then
      -- Late or superseded input fails; nothing is recorded.
      return tc_private.err('stale_round', tc_private.snapshot(v_room.id, v_uid));
    end if;
    if not (v_me.id = any (v_round.roster)) then
      return tc_private.err('not_in_round');
    end if;
    if v_round.kind = 'mind' then
      v_choice := v_args ->> 'choice';  -- null means pass
      if v_choice is not null and not exists (
           select 1 from tc_private.mind_items mi
            where mi.id = v_round.content ->> 'item' and v_choice = any (mi.options)) then
        return tc_private.err('invalid');
      end if;
      insert into tc_private.round_inputs (round_id, member_id, value)
      values (v_round.id, v_me.id, jsonb_build_object(
                'choice', v_choice,
                'share', v_choice is not null and coalesce(v_args ->> 'share' = 'true', false)))
      on conflict (round_id, member_id) do update set value = excluded.value, updated_at = clock_timestamp();
      perform tc_private.maybe_finish_round(v_room.id);
    elsif v_round.kind = 'curiosity' then
      v_n := tc_private.to_int(v_args ->> 'index');
      if v_n is null then
        delete from tc_private.round_inputs where round_id = v_round.id and member_id = v_me.id;
      elsif v_n < 0 or v_n >= jsonb_array_length(v_round.content -> 'options') then
        return tc_private.err('invalid');
      else
        insert into tc_private.round_inputs (round_id, member_id, value)
        values (v_round.id, v_me.id, jsonb_build_object('index', v_n))
        on conflict (round_id, member_id) do update set value = excluded.value, updated_at = clock_timestamp();
      end if;
    else
      if v_round.status <> 'opt_in' then
        return tc_private.err('stale_round', tc_private.snapshot(v_room.id, v_uid));
      end if;
      insert into tc_private.round_inputs (round_id, member_id, value)
      values (v_round.id, v_me.id, jsonb_build_object('willing', coalesce(v_args ->> 'willing' = 'true', false)))
      on conflict (round_id, member_id) do update set value = excluded.value, updated_at = clock_timestamp();
      perform tc_private.maybe_finish_round(v_room.id);
    end if;

  when 'close_round' then
    if not v_open_round or v_round.id is distinct from tc_private.to_uuid(v_args ->> 'roundId') then
      return tc_private.err('stale_round', tc_private.snapshot(v_room.id, v_uid));
    end if;
    if v_round.kind = 'mind' then
      -- "Reveal with the answers in": nobody waits for an absent person.
      perform tc_private.reveal_mind(v_round.id);
    elsif v_round.kind = 'curiosity' then
      select array_agg(t.card order by t.idx), array_agg(t.n order by t.idx)
        into v_cards, v_counts
        from (
          select o.card, o.idx,
                 (select count(*)
                    from tc_private.round_inputs i
                   where i.round_id = v_round.id
                     and i.member_id = any (v_active)
                     and i.value ->> 'index' = (o.idx - 1)::text) as n
            from jsonb_array_elements_text(v_round.content -> 'options') with ordinality as o(card, idx)
        ) t;
      -- Most chosen wins; a tie (or no choice at all) is settled by chance, once, here.
      select s.i into v_index
        from generate_subscripts(v_counts, 1) as s(i)
       order by v_counts[s.i] desc, random()
       limit 1;
      v_choice := v_cards[v_index];
      update tc_private.rounds
         set status = 'done', result = jsonb_build_object('chosen', v_index - 1, 'counts', to_jsonb(v_counts))
       where id = v_round.id;
      -- Positions are cleared after the round.
      delete from tc_private.round_inputs where round_id = v_round.id;
      update tc_private.rooms
         set center = 'card', current_card = v_choice, card_note = null,
             card_pool = jsonb_build_object('decks', jsonb_build_array((select c.deck from tc_private.cards c where c.id = v_choice))),
             card_others = array(select x from unnest(v_cards) as x where x <> v_choice),
             card_choices = jsonb_build_object('cardIds', to_jsonb(v_cards), 'counts', to_jsonb(v_counts)),
             current_round = null,
             used_cards = used_cards || v_choice,
             seq = seq + 1
       where id = v_room.id;
    else
      if v_round.status <> 'opt_in' then
        return tc_private.err('stale_round', tc_private.snapshot(v_room.id, v_uid));
      end if;
      v_pool := array(
        select i.member_id from tc_private.round_inputs i
         where i.round_id = v_round.id and i.member_id = any (v_active) and i.value ->> 'willing' = 'true');
      if cardinality(v_pool) < 2 then
        return tc_private.err('not_enough_willing');
      end if;
      perform tc_private.draw_pair(v_room.id, v_round.id, v_pool);
    end if;

  when 'cancel_round' then
    if not v_open_round or v_round.id is distinct from tc_private.to_uuid(v_args ->> 'roundId') then
      return tc_private.err('stale_round', tc_private.snapshot(v_room.id, v_uid));
    end if;
    perform tc_private.end_round(v_room.id, v_round.id, null);

  when 'pair_redraw' then
    if v_round.kind is distinct from 'pair' or v_round.status is distinct from 'revealed' then
      return tc_private.err('no_pair');
    end if;
    v_pool := array(
      select w::uuid from jsonb_array_elements_text(v_round.secret -> 'willing') as w
       where w::uuid = any (v_active));
    if cardinality(v_pool) < 2 then
      return tc_private.err('not_enough_willing');
    end if;
    perform tc_private.draw_pair(v_room.id, v_round.id, v_pool);

  when 'pair_pass' then
    -- Either person in the pair can pass, with no reason shown.
    if v_round.kind is distinct from 'pair' or v_round.status is distinct from 'revealed'
       or not (v_me.id::text in (select jsonb_array_elements_text(v_round.content -> 'pair'))) then
      return tc_private.err('not_in_pair');
    end if;
    v_pool := array(
      select w::uuid from jsonb_array_elements_text(v_round.secret -> 'willing') as w
       where w::uuid <> v_me.id and w::uuid = any (v_active));
    if cardinality(v_pool) >= 2 then
      perform tc_private.draw_pair(v_room.id, v_round.id, v_pool);
    else
      perform tc_private.end_round(v_room.id, v_round.id, 'Let''s try something else.');
    end if;

  when 'pair_lighter' then
    if v_round.kind is distinct from 'pair' or v_round.status is distinct from 'revealed' then
      return tc_private.err('no_pair');
    end if;
    update tc_private.rounds
       set content = jsonb_set(content, '{lighter}', to_jsonb(not coalesce(content ->> 'lighter' = 'true', false)))
     where id = v_round.id;

  -- ------------------------------------------------------------ turns
  when 'pass_turn' then
    -- The holder passes, or anyone moves the turn on (e.g. the holder stepped
    -- away). "from" names the turn being passed, so two clicks move it once.
    if not v_room.turns then
      return tc_private.err('invalid');
    end if;
    v_target := tc_private.to_uuid(v_args ->> 'from');
    if v_target is distinct from v_turn then
      return tc_private.err('conflict', tc_private.snapshot(v_room.id, v_uid));
    end if;
    update tc_private.rooms set turn_member = tc_private.next_turn(id, coalesce(v_turn, v_me.id)) where id = v_room.id;

  when 'set_turns' then
    if coalesce(v_args ->> 'on', '') not in ('true', 'false') then
      return tc_private.err('invalid');
    end if;
    update tc_private.rooms
       set turns = (v_args ->> 'on') = 'true',
           turn_member = case when (v_args ->> 'on') = 'true' then coalesce(v_turn, v_me.id) else turn_member end
     where id = v_room.id;

  -- ------------------------------------------------------------ logistics (host only)
  when 'rotate_invite' then
    if v_room.host_member is distinct from v_me.id then
      return tc_private.err('not_host');
    end if;
    v_token := tc_private.new_invite(v_room.id, v_room.expires_at);
    v_result := v_result || jsonb_build_object('data', jsonb_build_object('inviteToken', v_token));

  when 'set_lock' then
    if v_room.host_member is distinct from v_me.id then
      return tc_private.err('not_host');
    end if;
    update tc_private.rooms set locked = coalesce(v_args ->> 'locked' = 'true', false) where id = v_room.id;

  when 'transfer_host' then
    if v_room.host_member is distinct from v_me.id then
      return tc_private.err('not_host');
    end if;
    v_target := tc_private.to_uuid(v_args ->> 'memberId');
    if v_target is null or not (v_target = any (v_active)) then
      return tc_private.err('invalid');
    end if;
    update tc_private.rooms set host_member = v_target where id = v_room.id;

  when 'remove_member' then
    if v_room.host_member is distinct from v_me.id then
      return tc_private.err('not_host');
    end if;
    v_target := tc_private.to_uuid(v_args ->> 'memberId');
    if v_target is null or v_target = v_me.id or not (v_target = any (v_active)) then
      return tc_private.err('invalid');
    end if;
    update tc_private.room_members set status = 'removed', left_at = now() where id = v_target;
    delete from tc_private.round_inputs where member_id = v_target;
    if v_turn = v_target then
      update tc_private.rooms set turn_member = tc_private.next_turn(id, v_target) where id = v_room.id;
    end if;
    -- Tell the current channel, then rotate the channel and the invite: the
    -- removed browser stops hearing about changes and its link stops working.
    perform tc_private.notify(v_room.id, v_room.version + 1, v_room.topic_epoch);
    update tc_private.rooms set topic_epoch = topic_epoch + 1 where id = v_room.id;
    v_token := tc_private.new_invite(v_room.id, v_room.expires_at);
    v_result := v_result || jsonb_build_object('data', jsonb_build_object('inviteToken', v_token));
    if tc_private.after_departure(v_room.id, v_target) then
      return jsonb_build_object('ok', true, 'closed', true);
    end if;

  -- ------------------------------------------------------------ leaving
  when 'leave' then
    update tc_private.room_members set status = 'left', left_at = now() where id = v_me.id;
    delete from tc_private.round_inputs where member_id = v_me.id;
    if not exists (select 1 from tc_private.room_members m where m.room_id = v_room.id and m.status = 'active') then
      -- The last person out closes the table; everything in it is deleted.
      delete from tc_private.rooms where id = v_room.id;
      return jsonb_build_object('ok', true, 'closed', true);
    end if;
    if v_turn = v_me.id then
      update tc_private.rooms set turn_member = tc_private.next_turn(id, v_me.id) where id = v_room.id;
    end if;
    if v_room.host_member = v_me.id then
      -- Logistics pass to whoever has been here longest. Nobody's session ends.
      update tc_private.rooms
         set host_member = (select m.id from tc_private.room_members m
                             where m.room_id = v_room.id and m.status = 'active'
                             order by m.joined_at, m.seat
                             limit 1)
       where id = v_room.id;
    end if;
    if tc_private.after_departure(v_room.id, v_me.id) then
      return jsonb_build_object('ok', true, 'closed', true);
    end if;
    v_left := true;

  else
    return tc_private.err('unknown_command');
  end case;

  -- Anything private about a round ends with it (e.g. who said yes to a pair,
  -- kept unshown only so a different pair can be drawn).
  update tc_private.rounds x
     set secret = '{}'::jsonb
   where x.room_id = v_room.id
     and x.secret <> '{}'::jsonb
     and x.id is distinct from (select rm.current_round from tc_private.rooms rm where rm.id = v_room.id);

  update tc_private.rooms set version = version + 1 where id = v_room.id returning * into v_room;
  if p_command_id is not null then
    -- The stored result never includes an invite token.
    insert into tc_private.processed_commands (room_id, member_id, command_id, result)
    values (v_room.id, v_me.id, p_command_id, v_result - 'data')
    on conflict do nothing;
  end if;
  perform tc_private.notify(v_room.id, v_room.version, v_room.topic_epoch);
  if v_left then
    return v_result;
  end if;
  return v_result || jsonb_build_object('snapshot', tc_private.snapshot(v_room.id, v_uid));
end
$$;

-- ======================================================================
-- Privileges
-- ======================================================================

revoke execute on all functions in schema tc_private from public, anon, authenticated;

revoke all on function public.tc_create_room(text, integer, jsonb) from public, anon;
grant execute on function public.tc_create_room(text, integer, jsonb) to authenticated;

revoke all on function public.tc_join_room(text, text, integer) from public, anon;
grant execute on function public.tc_join_room(text, text, integer) to authenticated;

revoke all on function public.tc_get_snapshot(uuid) from public, anon;
grant execute on function public.tc_get_snapshot(uuid) to authenticated;

revoke all on function public.tc_command(uuid, text, jsonb, uuid, bigint) from public, anon;
grant execute on function public.tc_command(uuid, text, jsonb, uuid, bigint) to authenticated;
