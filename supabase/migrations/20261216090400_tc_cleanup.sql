-- Talking Cards V1 · 5/6 · Expiry and cleanup
--
-- Expiry is enforced on every call (an expired room behaves as if it does not
-- exist). These jobs then delete what is left:
--   tc-cleanup-rooms  every 10 min: expired/closed rooms with all their
--                     members, rounds, inputs, invites and command records;
--                     rate-limit records older than a day.
--   tc-cleanup-guests daily: anonymous guest accounts older than 24 hours with
--                     no active seat. This deletes *every* such anonymous user
--                     in the project, which is why the setup guide asks for a
--                     dedicated Supabase project.
-- Supabase's own logs and backups follow Supabase's retention, not this.

create or replace function tc_private.cleanup()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from tc_private.rooms where expires_at < now() or status = 'closed';
  delete from tc_private.rate_events where at < now() - interval '1 day';
  delete from tc_private.processed_commands where created_at < now() - interval '1 day';
end
$$;

create or replace function tc_private.cleanup_guest_users()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from auth.users u
   where u.is_anonymous is true
     and u.created_at < now() - interval '24 hours'
     and not exists (
       select 1 from tc_private.room_members m where m.user_id = u.id and m.status = 'active');
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

revoke execute on function tc_private.cleanup() from public, anon, authenticated;
revoke execute on function tc_private.cleanup_guest_users() from public, anon, authenticated;

-- Schedule both jobs with pg_cron (Supabase Cron). If the extension cannot be
-- enabled here, enable it under Integrations → Cron and run this file again.
do $$
begin
  begin
    create extension if not exists pg_cron with schema pg_catalog;
  exception when others then
    raise notice 'Talking Cards: pg_cron is not available (%). Cleanup is not scheduled yet.', sqlerrm;
    return;
  end;
  begin
    perform cron.schedule('tc-cleanup-rooms', '*/10 * * * *', 'select tc_private.cleanup()');
    perform cron.schedule('tc-cleanup-guests', '17 3 * * *', 'select tc_private.cleanup_guest_users()');
  exception when others then
    raise notice 'Talking Cards: could not schedule cleanup (%).', sqlerrm;
  end;
end
$$;
