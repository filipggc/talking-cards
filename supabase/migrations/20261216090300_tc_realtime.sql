-- Talking Cards V1 · 4/6 · Private Realtime channels
--
-- Each room has one private channel, topic "tc:<room id>:<epoch>". Only active
-- members of an open room may join it. Members may receive broadcasts (sent by
-- the database, carrying only a version number) and share presence (a
-- connection dot). Nobody may *send* broadcasts on it: there is no insert
-- policy for the broadcast extension, so a forged client message cannot reach
-- anyone, and clients never treat a broadcast as state anyway.
--
-- Also required (dashboard): Realtime → Settings → turn OFF "Allow public access".
--
-- Note: Realtime caches a member's authorization for the life of their
-- connection (until their JWT refreshes). Removing someone therefore also bumps
-- the room's epoch, which moves everyone else to a new topic.

create or replace function tc_private.can_use_topic(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_parts text[];
begin
  if p_topic is null or p_topic !~ '^tc:[0-9a-f-]{36}:[0-9]{1,9}$' then
    return false;
  end if;
  v_parts := string_to_array(p_topic, ':');
  return exists (
    select 1
      from tc_private.rooms rm
      join tc_private.room_members m on m.room_id = rm.id
     where rm.id = v_parts[2]::uuid
       and rm.topic_epoch = v_parts[3]::integer
       and rm.status = 'open'
       and rm.expires_at > now()
       and m.user_id = auth.uid()
       and m.status = 'active');
exception when others then
  return false;
end
$$;

-- The policy runs as the joining user, so it needs to reach this one function.
grant usage on schema tc_private to authenticated;
revoke all on function tc_private.can_use_topic(text) from public, anon;
grant execute on function tc_private.can_use_topic(text) to authenticated;

-- RLS is already enabled on realtime.messages; do not ALTER the table.
drop policy if exists "tc: members receive room updates" on realtime.messages;
create policy "tc: members receive room updates"
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and tc_private.can_use_topic((select realtime.topic()))
  );

drop policy if exists "tc: members share presence" on realtime.messages;
create policy "tc: members share presence"
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'presence'
    and tc_private.can_use_topic((select realtime.topic()))
  );
