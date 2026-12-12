-- ============================================================================
-- 0030 — Run the listing expiry sweep on a schedule.
--
-- expire_stale_listings() existed with no caller, so `expires_at` was written
-- (90 days on activation) and never enforced. This schedules it hourly.
--
-- The sweep is SECURITY DEFINER owned by postgres, so pg_cron can call it
-- directly; 0029 only removes anon/authenticated/public, not the owner.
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
  perform cron.unschedule(jobid)
     from cron.job
    where jobname = 'expire-stale-listings';

  perform cron.schedule(
    'expire-stale-listings',
    '5 * * * *',
    'select public.expire_stale_listings()'
  );
end
$scheduler$;
