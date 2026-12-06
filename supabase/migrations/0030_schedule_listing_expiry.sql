-- ============================================================================
-- 0030 — Run the listing expiry sweep on a schedule.
--
-- expire_stale_listings() existed with no caller, so `expires_at` was written
-- (90 days on activation) and never enforced. This schedules it hourly.
--
-- The sweep is SECURITY DEFINER owned by postgres, so pg_cron (which runs a
-- job as the user that scheduled it) can call it directly; the 0029 revoke
-- only removes anon/authenticated/public, not the owner. No wrapper function
-- is needed: a wrapper that is itself service_role-owned would still execute
-- the sweep as its postgres owner.
--
-- pg_cron is a hosted extension: if it is not available (local PGlite, a bare
-- Postgres) the migration installs nothing and only raises a notice. On hosted
-- Supabase, enable pg_cron first (Dashboard -> Database -> Extensions) if
-- `create extension pg_cron` is rejected; the migration is idempotent and can
-- be re-run. The sweep itself is covered by tests/listing-expiry.test.ts.
-- ============================================================================

do $scheduler$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is unavailable: schedule "select public.expire_stale_listings()" hourly';
    return;
  end if;

  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute 'create extension pg_cron';
  end if;

  -- Re-running the migration must not stack jobs.
  execute $sql$
    select cron.unschedule(jobid)
      from cron.job
     where jobname = 'expire-stale-listings'
  $sql$;

  execute $sql$
    select cron.schedule(
      'expire-stale-listings',
      '5 * * * *',
      'select public.expire_stale_listings()'
    )
  $sql$;
end
$scheduler$;
