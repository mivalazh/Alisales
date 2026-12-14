-- ============================================================================
-- 0032 — Durable monitoring events
--
-- The monitor feed lived in a JSON file, which on Workers is isolate memory: an
-- event written by one instance was invisible to every other instance, so the
-- admin page could miss a 429 the neighbouring isolate had just recorded.
-- One row per report fixes that — every instance writes to the same project and
-- every instance reads the same window back.
--
-- The server sanitises every field before it reaches this table
-- (`lib/monitoring/events.ts`), so the columns are that sanitised contract:
-- `message`/`digest`/`status` belong to an error row, and
-- `metric`/`value`/`rating`/`navigation_type` to a vital row.
--
-- Service role only: monitoring data is not public and the browser never reads
-- it directly. Rows older than seven days are dropped by the job below.
-- ============================================================================

create table if not exists public.monitor_events (
  id text primary key,
  kind text not null check (kind in ('error', 'vital')),
  at timestamptz not null,
  route text not null default '',
  source text not null default 'server',
  message text,
  digest text,
  status integer,
  metric text,
  value double precision,
  rating text,
  navigation_type text,
  created_at timestamptz not null default now()
);

create index if not exists monitor_events_at_idx
  on public.monitor_events (at desc);

alter table public.monitor_events enable row level security;

revoke all on public.monitor_events from anon, authenticated;
grant select, insert, update, delete on public.monitor_events to service_role;

comment on table public.monitor_events is
  'Durable monitor feed: one sanitised client or server report per row, shared by every app instance.';

-- Keep the table bounded without a read-time cost. Same shape as 0030: pg_cron
-- is a hosted extension, so an environment without it only raises a notice.
do $scheduler$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is unavailable: delete public.monitor_events rows older than 7 days on a schedule';
    return;
  end if;

  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute 'create extension pg_cron';
  end if;

  perform cron.unschedule(jobid)
     from cron.job
    where jobname = 'purge-monitor-events';

  perform cron.schedule(
    'purge-monitor-events',
    '15 3 * * *',
    $sql$delete from public.monitor_events where at < now() - interval '7 days'$sql$
  );
end
$scheduler$;
