-- Talking Cards V1 · 6/6 · Self-test
--
-- Run in the Supabase SQL editor after setup:
--
--     select * from tc_private.self_test();
--
-- It simulates up to 14 guests (by setting the JWT claims Supabase uses),
-- exercises every command through the same public functions the browser
-- calls, and checks the privacy and concurrency rules. Everything runs inside
-- a transaction that is rolled back at the end: no rooms, guests or messages
-- are left behind. Concurrency between *separate* connections and the
-- Realtime server itself are not covered here; see docs/TESTING.md.

create or replace function tc_private.self_test()
returns table (check_name text, passed boolean, detail text)
language plpgsql
volatile
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_users uuid[];
  v_member uuid[];
  v_res jsonb;
  v_snap jsonb;
  v_room uuid;
  v_room2 uuid;
  v_token text;
  v_new_token text;
  v_round text;
  v_choice text;
  v_channel text;
  v_version bigint;
  v_cmd uuid;
  v_ok boolean;
  v_text text;
  v_n integer;
  v_room3 uuid;
  v_ids uuid[];
  v_h uuid[];
  v_snap2 jsonb;
begin
  begin
    v_users := array(select gen_random_uuid() from generate_series(1, 17));

    -- ------------------------------------------------------------ setup
    v_out := v_out || jsonb_build_object(
      'check', 'library seeded: 100 cards, 8 mind-reading items, 8 pair invitations, 5 stages',
      'passed', (select count(*) from tc_private.cards) = 100
            and (select count(*) from tc_private.mind_items) = 8
            and (select count(*) from tc_private.pair_invites) = 8
            and (select count(*) from tc_private.stages) = 5,
      'detail', null);
    v_out := v_out || jsonb_build_object(
      'check', 'row level security is on for every private table',
      'passed', not exists (
        select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'tc_private' and c.relkind = 'r' and not c.relrowsecurity),
      'detail', null);
    v_out := v_out || jsonb_build_object(
      'check', 'Realtime channel policies installed',
      'passed', (select count(*) from pg_policies p
                  where p.schemaname = 'realtime' and p.tablename = 'messages' and p.policyname like 'tc:%') = 2,
      'detail', null);
    begin
      execute 'select count(*) from cron.job where jobname in (''tc-cleanup-rooms'', ''tc-cleanup-guests'')' into v_n;
      v_out := v_out || jsonb_build_object('check', 'cleanup jobs scheduled', 'passed', v_n = 2, 'detail', v_n || ' of 2 found');
    exception when others then
      v_out := v_out || jsonb_build_object('check', 'cleanup jobs scheduled', 'passed', false,
                                           'detail', 'pg_cron not available: ' || sqlerrm);
    end;

    set local role authenticated;

    -- ------------------------------------------------------------ B01 / B02 create and join
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[1], 'role', 'authenticated')::text, true);
    v_res := public.tc_create_room('Ana', 3, '{"mode":"free-play","depth":2,"turns":false}'::jsonb);
    v_room := (v_res ->> 'roomId')::uuid;
    v_token := v_res ->> 'inviteToken';
    v_out := v_out || jsonb_build_object(
      'check', 'B01 a guest creates a table and gets an invite link',
      'passed', v_res ->> 'ok' = 'true' and char_length(v_token) = 43 and v_res #>> '{snapshot,me,isHost}' = 'true',
      'detail', left(v_res::text, 300));

    v_ok := true;
    v_text := null;
    for k in 2..12 loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[k], 'role', 'authenticated')::text, true);
      v_res := public.tc_join_room(v_token, 'Guest ' || k, null);
      if coalesce(v_res ->> 'ok', '') <> 'true' then
        v_ok := false;
        v_text := v_res::text;
      end if;
    end loop;
    v_snap := v_res -> 'snapshot';
    v_out := v_out || jsonb_build_object('check', 'B01 eleven more guests join with the link', 'passed', v_ok, 'detail', v_text);
    v_out := v_out || jsonb_build_object(
      'check', 'B02 twelve people get twelve distinct seats',
      'passed', jsonb_array_length(v_snap -> 'members') = 12
            and (select count(distinct m ->> 'seat') from jsonb_array_elements(v_snap -> 'members') as m) = 12,
      'detail', null);
    v_member := array(
      select (select (m ->> 'id')::uuid
                from jsonb_array_elements(v_snap -> 'members') as m
               where m ->> 'name' = case when g = 1 then 'Ana' else 'Guest ' || g end)
        from generate_series(1, 12) as g
       order by g);

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[13], 'role', 'authenticated')::text, true);
    v_res := public.tc_join_room(v_token, 'Thirteen', null);
    v_out := v_out || jsonb_build_object('check', 'B02 a 13th guest is turned away clearly',
                                         'passed', v_res ->> 'code' = 'room_full', 'detail', v_res ->> 'code');
    v_res := public.tc_join_room(repeat('x', 43), 'Thirteen', null);
    v_out := v_out || jsonb_build_object('check', 'an unknown invite is refused',
                                         'passed', v_res ->> 'code' = 'invite_invalid', 'detail', v_res ->> 'code');
    v_res := public.tc_create_room(E'bad\u0007name', null, '{}'::jsonb);
    v_out := v_out || jsonb_build_object('check', 'B10 control characters in a name are rejected',
                                         'passed', v_res ->> 'code' = 'name_invalid', 'detail', v_res ->> 'code');

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    v_res := public.tc_join_room(v_token, 'Guest 2', null);
    v_out := v_out || jsonb_build_object(
      'check', 'B04 the same guest joining again keeps one seat (no duplicate)',
      'passed', v_res ->> 'ok' = 'true' and jsonb_array_length(v_res #> '{snapshot,members}') = 12,
      'detail', null);

    -- ------------------------------------------------------------ B05 isolation and privileges
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[14], 'role', 'authenticated')::text, true);
    v_res := public.tc_create_room('Outsider', null, '{}'::jsonb);
    v_room2 := (v_res ->> 'roomId')::uuid;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[1], 'role', 'authenticated')::text, true);
    v_res := public.tc_get_snapshot(v_room2);
    v_ok := v_res ->> 'code' = 'not_member';
    v_res := public.tc_command(v_room2, 'draw', '{"deck":"lets-laugh"}'::jsonb, gen_random_uuid(), 1);
    v_ok := v_ok and v_res ->> 'code' = 'not_member';
    v_out := v_out || jsonb_build_object('check', 'B05 a guest of one table can neither read nor change another',
                                         'passed', v_ok, 'detail', null);

    v_ok := true;
    begin
      perform count(*) from tc_private.rooms;
      v_ok := false;
    exception when insufficient_privilege then
      null;
    end;
    begin
      perform tc_private.snapshot(v_room, v_users[1]);
      v_ok := false;
    exception when insufficient_privilege then
      null;
    end;
    v_out := v_out || jsonb_build_object('check', 'C01 private tables and internal functions are closed to guests',
                                         'passed', v_ok, 'detail', null);

    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
    v_ok := false;
    begin
      perform public.tc_get_snapshot(v_room);
    exception when insufficient_privilege then
      v_ok := true;
    end;
    set local role authenticated;
    v_out := v_out || jsonb_build_object('check', 'the API refuses callers without a guest session',
                                         'passed', v_ok, 'detail', null);

    -- ------------------------------------------------------------ B03 concurrent draws, B07 idempotency
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[1], 'role', 'authenticated')::text, true);
    v_version := (public.tc_get_snapshot(v_room) #>> '{snapshot,version}')::bigint;
    v_res := public.tc_command(v_room, 'draw', '{"deck":"lets-laugh"}'::jsonb, gen_random_uuid(), v_version);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    v_snap := public.tc_command(v_room, 'draw', '{"deck":"lets-laugh"}'::jsonb, gen_random_uuid(), v_version);
    v_out := v_out || jsonb_build_object(
      'check', 'B03 two draws based on the same version consume exactly one card',
      'passed', v_res ->> 'ok' = 'true' and v_snap ->> 'code' = 'conflict'
            and (v_snap #>> '{snapshot,decks,lets-laugh,left}')::integer = 11,
      'detail', v_snap ->> 'code');

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[1], 'role', 'authenticated')::text, true);
    v_version := (v_snap #>> '{snapshot,version}')::bigint;
    v_cmd := gen_random_uuid();
    v_res := public.tc_command(v_room, 'skip', '{}'::jsonb, v_cmd, v_version);
    v_snap := public.tc_command(v_room, 'skip', '{}'::jsonb, v_cmd, v_version);
    v_out := v_out || jsonb_build_object(
      'check', 'B07 a repeated command id is applied once',
      'passed', v_res ->> 'ok' = 'true' and v_snap ->> 'replayed' = 'true'
            and v_snap #>> '{snapshot,version}' = v_res #>> '{snapshot,version}',
      'detail', null);

    -- ------------------------------------------------------------ C01 / C02 mind reading
    v_version := (v_res #>> '{snapshot,version}')::bigint;
    v_res := public.tc_command(v_room, 'start_round', '{"kind":"mind"}'::jsonb, gen_random_uuid(), v_version);
    v_round := v_res #>> '{snapshot,round,id}';
    v_choice := (v_res #>> '{snapshot,round,itemId}') || '-a';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room, 'respond',
               jsonb_build_object('roundId', v_round, 'choice', v_choice, 'share', true), gen_random_uuid(), null);
    v_ok := v_res #>> '{snapshot,round,mine,choice}' = v_choice;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[3], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room, 'respond',
               jsonb_build_object('roundId', v_round, 'choice', null, 'share', false), gen_random_uuid(), null);
    v_ok := v_ok and v_res #>> '{snapshot,round,mine,status}' = 'passed';
    v_out := v_out || jsonb_build_object('check', 'C02 answering and passing are both private and allowed',
                                         'passed', v_ok, 'detail', null);

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[4], 'role', 'authenticated')::text, true);
    v_snap := public.tc_get_snapshot(v_room);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[1], 'role', 'authenticated')::text, true);
    v_res := public.tc_get_snapshot(v_room);
    v_out := v_out || jsonb_build_object(
      'check', 'C01 before the reveal, others (the creator too) see only a count',
      'passed', position(v_choice in v_snap::text) = 0 and position(v_choice in v_res::text) = 0
            and (v_snap #>> '{snapshot,round,doneCount}')::integer = 2,
      'detail', null);

    v_version := (v_res #>> '{snapshot,version}')::bigint;
    v_res := public.tc_command(v_room, 'close_round', jsonb_build_object('roundId', v_round), gen_random_uuid(), v_version);
    v_out := v_out || jsonb_build_object(
      'check', 'C01 the reveal shows an unnamed count of shared answers only',
      'passed', v_res #>> '{snapshot,round,status}' = 'revealed'
            and (v_res #>> array['snapshot', 'round', 'result', 'counts', v_choice])::integer = 1
            and (v_res #>> '{snapshot,round,result,shared}')::integer = 1,
      'detail', left(coalesce(v_res #>> '{snapshot,round,result}', v_res::text), 300));

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[5], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room, 'respond',
               jsonb_build_object('roundId', v_round, 'choice', v_choice, 'share', true), gen_random_uuid(), null);
    v_out := v_out || jsonb_build_object('check', 'B07 a late answer to a closed round is refused',
                                         'passed', v_res ->> 'code' = 'stale_round', 'detail', v_res ->> 'code');

    reset role;
    v_out := v_out || jsonb_build_object(
      'check', 'C01 individual answers are deleted at the reveal',
      'passed', not exists (select 1 from tc_private.round_inputs ri where ri.round_id = v_round::uuid),
      'detail', null);
    set local role authenticated;

    -- ------------------------------------------------------------ C03 follow your curiosity
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[1], 'role', 'authenticated')::text, true);
    v_version := (public.tc_get_snapshot(v_room) #>> '{snapshot,version}')::bigint;
    v_res := public.tc_command(v_room, 'start_round', '{"kind":"curiosity"}'::jsonb, gen_random_uuid(), v_version);
    v_round := v_res #>> '{snapshot,round,id}';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    perform public.tc_command(v_room, 'respond', jsonb_build_object('roundId', v_round, 'index', 0), gen_random_uuid(), null);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[3], 'role', 'authenticated')::text, true);
    perform public.tc_command(v_room, 'respond', jsonb_build_object('roundId', v_round, 'index', 1), gen_random_uuid(), null);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[4], 'role', 'authenticated')::text, true);
    perform public.tc_command(v_room, 'respond', jsonb_build_object('roundId', v_round, 'index', 1), gen_random_uuid(), null);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    perform public.tc_command(v_room, 'respond', jsonb_build_object('roundId', v_round, 'index', 1), gen_random_uuid(), null);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[5], 'role', 'authenticated')::text, true);
    v_snap := public.tc_get_snapshot(v_room);
    v_out := v_out || jsonb_build_object(
      'check', 'C03 live choices are visible to all, and a changed choice counts once',
      'passed', jsonb_array_length(v_snap #> '{snapshot,round,options,1,votes}') = 3
            and jsonb_array_length(v_snap #> '{snapshot,round,options,0,votes}') = 0,
      'detail', left(coalesce(v_snap #>> '{snapshot,round,options}', v_snap::text), 300));
    v_text := v_snap #>> '{snapshot,round,options,1,cardId}';
    v_res := public.tc_command(v_room, 'close_round', jsonb_build_object('roundId', v_round),
                               gen_random_uuid(), (v_snap #>> '{snapshot,version}')::bigint);
    v_out := v_out || jsonb_build_object(
      'check', 'C03 the most-chosen card opens; the other two stay available',
      'passed', v_res #>> '{snapshot,center,cardId}' = v_text
            and jsonb_array_length(v_res #> '{snapshot,center,others}') = 2,
      'detail', null);
    v_res := public.tc_command(v_room, 'open_card',
               jsonb_build_object('cardId', v_res #>> '{snapshot,center,others,0}'),
               gen_random_uuid(), (v_res #>> '{snapshot,version}')::bigint);
    v_out := v_out || jsonb_build_object('check', 'C03 the group can open one of the other choices instead',
                                         'passed', v_res ->> 'ok' = 'true', 'detail', v_res ->> 'code');

    reset role;
    v_out := v_out || jsonb_build_object(
      'check', 'curiosity offers only light cards, never The Unspoken; positions are cleared afterwards',
      'passed', not exists (
                  select 1 from tc_private.rounds x
                  cross join lateral jsonb_array_elements_text(x.content -> 'options') as o(card)
                  join tc_private.cards c on c.id = o.card
                 where x.id = v_round::uuid and (c.depth > 2 or c.deck = 'the-unspoken'))
            and not exists (select 1 from tc_private.round_inputs ri where ri.round_id = v_round::uuid),
      'detail', null);
    set local role authenticated;

    -- ------------------------------------------------------------ C04 the unexpected connection
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[1], 'role', 'authenticated')::text, true);
    v_version := (public.tc_get_snapshot(v_room) #>> '{snapshot,version}')::bigint;
    v_res := public.tc_command(v_room, 'start_round', '{"kind":"pair"}'::jsonb, gen_random_uuid(), v_version);
    v_round := v_res #>> '{snapshot,round,id}';
    -- While people decide, only the number of answers is visible, never how many said yes.
    v_ok := v_res #>> '{snapshot,round,status}' = 'opt_in' and not ((v_res #> '{snapshot,round}') ? 'willingCount');
    for k in 1..12 loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[k], 'role', 'authenticated')::text, true);
      v_res := public.tc_command(v_room, 'respond',
                 jsonb_build_object('roundId', v_round, 'willing', k in (3, 4)), gen_random_uuid(), null);
    end loop;
    v_out := v_out || jsonb_build_object(
      'check', 'C04 a pair is drawn only from people who said yes; no yes-count is shown while deciding',
      'passed', v_ok and v_res #>> '{snapshot,round,status}' = 'revealed'
            and (select array_agg(p::uuid order by p::uuid) from jsonb_array_elements_text(v_res #> '{snapshot,round,pair}') as p)
              = (select array_agg(x order by x) from unnest(array[v_member[3], v_member[4]]) as x),
      'detail', left(coalesce(v_res #>> '{snapshot,round}', v_res::text), 300));

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[3], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room, 'pair_lighter', '{}'::jsonb, gen_random_uuid(), null);
    v_ok := v_res #>> '{snapshot,round,lighter}' = 'true';
    v_res := public.tc_command(v_room, 'pair_pass', '{}'::jsonb, gen_random_uuid(), null);
    v_out := v_out || jsonb_build_object(
      'check', 'C04 either person can pass, with no reason shown',
      'passed', v_ok and v_res #>> '{snapshot,center,kind}' = 'idle' and v_res #>> '{snapshot,notice,text}' like 'Let%',
      'detail', null);
    reset role;
    v_out := v_out || jsonb_build_object(
      'check', 'C04 who said yes is forgotten once the pair round is over',
      'passed', not exists (select 1 from tc_private.rounds x where x.id = v_round::uuid and x.secret <> '{}'::jsonb),
      'detail', null);
    set local role authenticated;

    -- ------------------------------------------------------------ C06 depth consent
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[1], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room, 'start_vote', '{"kind":"depth","target":3}'::jsonb, gen_random_uuid(), null);
    v_round := v_res #>> '{snapshot,vote,id}';
    for k in 1..12 loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[k], 'role', 'authenticated')::text, true);
      v_res := public.tc_command(v_room, 'respond_vote',
                 jsonb_build_object('voteId', v_round, 'agree', k <> 5), gen_random_uuid(), null);
    end loop;
    v_out := v_out || jsonb_build_object(
      'check', 'C06 one private "not today" keeps depth where it is, without naming anyone',
      'passed', (v_res #>> '{snapshot,depthCap}')::integer = 2 and v_res #> '{snapshot,vote}' = 'null'::jsonb
            and position('Guest 5' in coalesce(v_res #>> '{snapshot,notice,text}', '')) = 0,
      'detail', v_res #>> '{snapshot,notice,text}');

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room, 'start_vote', '{"kind":"depth","target":3}'::jsonb, gen_random_uuid(), null);
    v_round := v_res #>> '{snapshot,vote,id}';
    for k in 1..12 loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[k], 'role', 'authenticated')::text, true);
      v_res := public.tc_command(v_room, 'respond_vote',
                 jsonb_build_object('voteId', v_round, 'agree', true), gen_random_uuid(), null);
    end loop;
    v_out := v_out || jsonb_build_object('check', 'C06 everyone saying yes opens depth 3',
                                         'passed', (v_res #>> '{snapshot,depthCap}')::integer = 3, 'detail', null);

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[12], 'role', 'authenticated')::text, true);
    perform public.tc_command(v_room, 'leave', '{}'::jsonb, gen_random_uuid(), null);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[13], 'role', 'authenticated')::text, true);
    v_res := public.tc_join_room(v_token, '<b>Bold</b>', null);
    v_out := v_out || jsonb_build_object('check', 'C06 a newcomer resets depth to 2 until everyone agrees again',
                                         'passed', (v_res #>> '{snapshot,depthCap}')::integer = 2, 'detail', v_res ->> 'code');
    v_out := v_out || jsonb_build_object(
      'check', 'B10 a name with markup is stored and returned as plain text',
      'passed', exists (select 1 from jsonb_array_elements(v_res #> '{snapshot,members}') as m where m ->> 'name' = '<b>Bold</b>'),
      'detail', null);

    -- ------------------------------------------------------------ C05 late joiner and leaver
    -- Here now: guests 1–11 and 13. Guest 11 leaves, a round starts, guest 12
    -- arrives mid-round, guest 10 leaves mid-round, everyone else answers.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[11], 'role', 'authenticated')::text, true);
    perform public.tc_command(v_room, 'leave', '{}'::jsonb, gen_random_uuid(), null);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[1], 'role', 'authenticated')::text, true);
    v_version := (public.tc_get_snapshot(v_room) #>> '{snapshot,version}')::bigint;
    v_res := public.tc_command(v_room, 'start_round', '{"kind":"mind"}'::jsonb, gen_random_uuid(), v_version);
    v_round := v_res #>> '{snapshot,round,id}';
    v_choice := (v_res #>> '{snapshot,round,itemId}') || '-b';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[12], 'role', 'authenticated')::text, true);
    v_res := public.tc_join_room(v_token, 'Guest 12', null);
    v_ok := v_res #>> '{snapshot,round,inRoster}' = 'false';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[10], 'role', 'authenticated')::text, true);
    perform public.tc_command(v_room, 'leave', '{}'::jsonb, gen_random_uuid(), null);
    foreach v_n in array array[1, 2, 3, 4, 5, 6, 7, 8, 9, 13] loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[v_n], 'role', 'authenticated')::text, true);
      v_res := public.tc_command(v_room, 'respond',
                 jsonb_build_object('roundId', v_round, 'choice', v_choice, 'share', true), gen_random_uuid(), null);
    end loop;
    v_out := v_out || jsonb_build_object(
      'check', 'C05 a late joiner watches; the round finishes without the person who left',
      'passed', v_ok and v_res #>> '{snapshot,round,status}' = 'revealed',
      'detail', v_res #>> '{snapshot,round,status}');

    -- ------------------------------------------------------------ depth and ending
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[7], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room, 'lower_depth', '{"to":1}'::jsonb, gen_random_uuid(), null);
    v_out := v_out || jsonb_build_object('check', 'anyone can lower depth, with no reason and no name attached',
                                         'passed', (v_res #>> '{snapshot,depthCap}')::integer = 1, 'detail', v_res ->> 'code');

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room, 'start_vote', '{"kind":"end"}'::jsonb, gen_random_uuid(), null);
    v_round := v_res #>> '{snapshot,vote,id}';
    foreach v_n in array array[1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13] loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[v_n], 'role', 'authenticated')::text, true);
      v_res := public.tc_command(v_room, 'respond_vote',
                 jsonb_build_object('voteId', v_round, 'agree', v_n <> 3), gen_random_uuid(), null);
    end loop;
    v_out := v_out || jsonb_build_object(
      'check', 'ending for everyone needs everyone; one private "keep playing" keeps the table',
      'passed', v_res ->> 'ok' = 'true' and v_res #>> '{snapshot,notice,text}' like 'The table stays open%',
      'detail', v_res #>> '{snapshot,notice,text}');

    -- ------------------------------------------------------------ B08 creator leaves
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[1], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room, 'leave', '{}'::jsonb, gen_random_uuid(), null);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    v_snap := public.tc_get_snapshot(v_room);
    v_out := v_out || jsonb_build_object(
      'check', 'B08 when the creator leaves, the table stays and logistics pass on',
      'passed', v_res ->> 'ok' = 'true' and v_snap #>> '{snapshot,me,isHost}' = 'true'
            and not exists (select 1 from jsonb_array_elements(v_snap #> '{snapshot,members}') as m where m ->> 'name' = 'Ana'),
      'detail', null);

    -- ------------------------------------------------------------ logistics
    perform public.tc_command(v_room, 'set_lock', '{"locked":true}'::jsonb, gen_random_uuid(), null);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[14], 'role', 'authenticated')::text, true);
    v_res := public.tc_join_room(v_token, 'Visitor', null);
    v_ok := v_res ->> 'code' = 'room_locked';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[3], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room, 'set_lock', '{"locked":false}'::jsonb, gen_random_uuid(), null);
    v_ok := v_ok and v_res ->> 'code' = 'not_host';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    perform public.tc_command(v_room, 'set_lock', '{"locked":false}'::jsonb, gen_random_uuid(), null);
    v_out := v_out || jsonb_build_object('check', 'the logistics role can pause arrivals; others cannot',
                                         'passed', v_ok, 'detail', null);

    v_res := public.tc_command(v_room, 'remove_member', jsonb_build_object('memberId', v_member[3]), gen_random_uuid(), null);
    v_new_token := v_res #>> '{data,inviteToken}';
    v_channel := v_res #>> '{snapshot,channel}';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[3], 'role', 'authenticated')::text, true);
    v_snap := public.tc_get_snapshot(v_room);
    v_ok := v_snap ->> 'code' = 'not_member';
    v_snap := public.tc_join_room(v_token, 'Guest 3', null);
    v_ok := v_ok and v_snap ->> 'code' = 'invite_invalid';
    v_snap := public.tc_join_room(v_new_token, 'Guest 3', null);
    v_out := v_out || jsonb_build_object(
      'check', 'removal is enforced on the server; the old link stops working; the same guest cannot rejoin',
      'passed', v_ok and v_snap ->> 'code' = 'removed' and char_length(v_new_token) = 43,
      'detail', v_snap ->> 'code');

    -- ------------------------------------------------------------ Realtime channel authorization
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    v_ok := tc_private.can_use_topic(v_channel)
            and not tc_private.can_use_topic('tc:' || v_room::text || ':1');
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[14], 'role', 'authenticated')::text, true);
    v_ok := v_ok and not tc_private.can_use_topic(v_channel);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[3], 'role', 'authenticated')::text, true);
    v_ok := v_ok and not tc_private.can_use_topic(v_channel);
    v_out := v_out || jsonb_build_object(
      'check', 'B05 only current members may join the room channel (not outsiders, not removed guests, not old channels)',
      'passed', v_ok, 'detail', v_channel);

    reset role;
    begin
      select count(*), coalesce(bool_and(x.payload - 'version' = '{}'::jsonb), true)
        into v_n, v_ok
        from realtime.messages x
       where x.topic like 'tc:' || v_room::text || ':%';
      v_out := v_out || jsonb_build_object(
        'check', 'Realtime messages from the database carry only a version number',
        'passed', v_ok,
        'detail', v_n || ' message(s) checked' || case when v_n = 0 then ' (none written: no client has connected today yet)' else '' end);
    exception when others then
      v_out := v_out || jsonb_build_object('check', 'Realtime messages from the database carry only a version number',
                                           'passed', null, 'detail', 'not checked: ' || sqlerrm);
    end;

    -- ------------------------------------------------------------ T turn-taking
    -- Guests 15 (A, creates), 16 and 17 (join). v_ids = their member ids;
    -- v_h = the turn holders in order. Guest of member x: v_users[14 + array_position(v_ids, x)].
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[15], 'role', 'authenticated')::text, true);
    v_res := public.tc_create_room('Turn A', null, '{}'::jsonb);
    v_room3 := (v_res ->> 'roomId')::uuid;
    v_text := v_res ->> 'inviteToken';
    v_ids := array[(v_res #>> '{snapshot,me,memberId}')::uuid];
    v_ok := v_res #>> '{snapshot,turns}' = 'true' and v_res #>> '{snapshot,turnMember}' = v_ids[1]::text;
    for k in 16..17 loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[k], 'role', 'authenticated')::text, true);
      v_res := public.tc_join_room(v_text, 'Turn ' || k, null);
      v_ids := v_ids || (v_res #>> '{snapshot,me,memberId}')::uuid;
    end loop;
    v_out := v_out || jsonb_build_object('check', 'T1 a new table takes turns, starting with whoever created it',
                                         'passed', v_ok and cardinality(v_ids) = 3 and v_ids[3] is not null,
                                         'detail', v_res #>> '{snapshot,turnMember}');

    -- Guest 17 (the last to join) is not the holder: no draw, no round.
    v_version := (v_res #>> '{snapshot,version}')::bigint;
    v_res := public.tc_command(v_room3, 'draw', '{"deck":"lets-laugh"}'::jsonb, gen_random_uuid(), v_version);
    v_snap := public.tc_command(v_room3, 'start_round', '{"kind":"mind"}'::jsonb, gen_random_uuid(), v_version);
    v_out := v_out || jsonb_build_object(
      'check', 'T2 only the person whose turn it is can deal a card or start a round',
      'passed', v_res ->> 'code' = 'not_your_turn' and v_snap ->> 'code' = 'not_your_turn'
            and (v_res #>> '{snapshot,decks,lets-laugh,left}')::integer = 12,
      'detail', coalesce(v_res ->> 'code', 'null') || ' / ' || coalesce(v_snap ->> 'code', 'null'));

    -- A deals: the turn moves on, the card stays A's.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[15], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room3, 'draw', '{"deck":"lets-laugh"}'::jsonb, gen_random_uuid(), v_version);
    v_h := array[v_ids[1], (v_res #>> '{snapshot,turnMember}')::uuid];
    v_out := v_out || jsonb_build_object(
      'check', 'T3 dealing a card passes the turn to the next seat',
      'passed', v_res ->> 'ok' = 'true' and v_h[2] = any (v_ids[2:3])
            and v_res #>> '{snapshot,center,drawnBy}' = v_ids[1]::text,
      'detail', left(v_res::text, 200));

    -- A may still run their card's follow-up without taking the turn back.
    v_version := (v_res #>> '{snapshot,version}')::bigint;
    v_res := public.tc_command(v_room3, 'start_round', '{"kind":"mind"}'::jsonb, gen_random_uuid(), v_version);
    v_ok := v_res ->> 'ok' = 'true' and v_res #>> '{snapshot,turnMember}' = v_h[2]::text;
    v_version := (v_res #>> '{snapshot,version}')::bigint;
    v_res := public.tc_command(v_room3, 'cancel_round', jsonb_build_object('roundId', v_res #>> '{snapshot,round,id}'),
                               gen_random_uuid(), v_version);
    v_out := v_out || jsonb_build_object(
      'check', 'T4 whoever dealt the card in the centre can start its round; the turn stays where it is',
      'passed', v_ok and v_res ->> 'ok' = 'true',
      'detail', coalesce(v_res ->> 'code', 'ok'));

    -- The second holder deals; the turn reaches the third person.
    v_version := (v_res #>> '{snapshot,version}')::bigint;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[14 + array_position(v_ids, v_h[2])], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room3, 'draw', '{"deck":"lets-laugh"}'::jsonb, gen_random_uuid(), v_version);
    v_h := v_h || (v_res #>> '{snapshot,turnMember}')::uuid;
    v_out := v_out || jsonb_build_object(
      'check', 'T5 the turn goes round the table: everyone gets one before anyone gets a second',
      'passed', v_res ->> 'ok' = 'true' and v_h[3] = any (v_ids) and v_h[3] <> v_h[1] and v_h[3] <> v_h[2],
      'detail', coalesce(v_res ->> 'code', 'ok'));

    -- The third holder passes; a second, stale pass does not move it again.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[14 + array_position(v_ids, v_h[3])], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room3, 'pass_turn', jsonb_build_object('from', v_h[3]), gen_random_uuid(), null);
    v_snap := public.tc_command(v_room3, 'pass_turn', jsonb_build_object('from', v_h[3]), gen_random_uuid(), null);
    v_out := v_out || jsonb_build_object(
      'check', 'T6 passing hands the turn on once, even if two people click',
      'passed', v_res #>> '{snapshot,turnMember}' = v_ids[1]::text and v_snap ->> 'code' = 'conflict'
            and v_snap #>> '{snapshot,turnMember}' = v_ids[1]::text,
      'detail', coalesce(v_res ->> 'code', 'ok') || ' / ' || coalesce(v_snap ->> 'code', 'ok'));

    -- A leaves while holding the turn: it moves to the next person still here.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[15], 'role', 'authenticated')::text, true);
    v_res := public.tc_command(v_room3, 'leave', '{}'::jsonb, gen_random_uuid(), null);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[14 + array_position(v_ids, v_h[3])], 'role', 'authenticated')::text, true);
    v_snap := public.tc_get_snapshot(v_room3);
    v_out := v_out || jsonb_build_object(
      'check', 'T7 when the person whose turn it is leaves, the turn moves on',
      'passed', v_res ->> 'ok' = 'true' and v_snap #>> '{snapshot,turnMember}' = v_h[2]::text,
      'detail', v_snap #>> '{snapshot,turnMember}');

    -- Turns off: anyone deals again.
    v_res := public.tc_command(v_room3, 'set_turns', '{"on":false}'::jsonb, gen_random_uuid(), null);
    v_version := (v_res #>> '{snapshot,version}')::bigint;
    v_snap2 := public.tc_command(v_room3, 'draw', '{"deck":"lets-laugh"}'::jsonb, gen_random_uuid(), v_version);
    v_out := v_out || jsonb_build_object(
      'check', 'T8 with turns off, anyone can deal',
      'passed', v_res #>> '{snapshot,turns}' = 'false' and v_snap2 ->> 'ok' = 'true'
            and v_snap2 #>> '{snapshot,turnMember}' is null,
      'detail', coalesce(v_snap2 ->> 'code', 'ok'));
    reset role;

    -- ------------------------------------------------------------ B09 expiry and cleanup
    update tc_private.rooms set expires_at = now() - interval '1 minute' where id = v_room;
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
    v_res := public.tc_get_snapshot(v_room);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[14], 'role', 'authenticated')::text, true);
    v_snap := public.tc_join_room(v_new_token, 'Late', null);
    v_out := v_out || jsonb_build_object(
      'check', 'B09 an expired table and its link stop working',
      'passed', v_res ->> 'code' = 'not_member' and v_snap ->> 'code' = 'invite_invalid',
      'detail', null);

    v_res := public.tc_command(v_room2, 'leave', '{}'::jsonb, gen_random_uuid(), null);
    reset role;
    perform tc_private.cleanup();
    v_out := v_out || jsonb_build_object(
      'check', 'B09 cleanup deletes the expired table with everything in it; the last person out closes theirs',
      'passed', not exists (select 1 from tc_private.rooms rm where rm.id in (v_room, v_room2))
            and not exists (select 1 from tc_private.room_members m where m.room_id in (v_room, v_room2))
            and v_res ->> 'closed' = 'true',
      'detail', null);

    raise exception 'tc_self_test_rollback';
  exception when others then
    if sqlerrm <> 'tc_self_test_rollback' then
      v_out := v_out || jsonb_build_object('check', 'self-test ran to the end', 'passed', false,
                                           'detail', sqlstate || ': ' || sqlerrm);
    end if;
  end;

  return query
    select e ->> 'check', (e ->> 'passed')::boolean, e ->> 'detail'
      from jsonb_array_elements(v_out) as e
    union all
    select 'SUMMARY',
           bool_and((e ->> 'passed')::boolean) filter (where e ->> 'passed' is not null and e ->> 'passed' <> 'null'),
           count(*) filter (where e ->> 'passed' = 'true') || ' passed, '
             || count(*) filter (where e ->> 'passed' = 'false') || ' failed, '
             || count(*) filter (where e ->> 'passed' is null or e ->> 'passed' = 'null') || ' not checked'
      from jsonb_array_elements(v_out) as e;
end
$$;

revoke execute on function tc_private.self_test() from public, anon, authenticated;
