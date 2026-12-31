-- ============================================================================
-- 0049 — Shared admin mutation rate limit
--
-- One fixed-window counter per admin account, stored in Postgres so separate
-- admin instances enforce the same budget. Service role only; the RPC updates
-- the counter in one atomic upsert.
-- ============================================================================

create table if not exists public.admin_mutation_rate_limits (
  bucket text not null,
  account_key text not null,
  request_count integer not null default 1 check (request_count > 0),
  reset_at timestamptz not null,
  primary key (bucket, account_key)
);

create index if not exists admin_mutation_rate_limits_reset_at_idx
  on public.admin_mutation_rate_limits (reset_at);

alter table public.admin_mutation_rate_limits enable row level security;

revoke all on public.admin_mutation_rate_limits from anon, authenticated, service_role;
grant select, insert, update, delete on public.admin_mutation_rate_limits to service_role;

create or replace function public.check_admin_mutation_rate_limit(
  p_bucket text,
  p_account_key text,
  p_limit integer,
  p_window_ms integer
) returns table (allowed boolean, retry_after_seconds integer)
language sql
security definer
set search_path = public
as $$
  with upserted as (
    insert into public.admin_mutation_rate_limits (bucket, account_key, request_count, reset_at)
    values (
      p_bucket,
      p_account_key,
      1,
      now() + (greatest(1, p_window_ms) * interval '1 millisecond')
    )
    on conflict (bucket, account_key) do update set
      request_count = case
        when public.admin_mutation_rate_limits.reset_at <= now() then 1
        else public.admin_mutation_rate_limits.request_count + 1
      end,
      reset_at = case
        when public.admin_mutation_rate_limits.reset_at <= now() then excluded.reset_at
        else public.admin_mutation_rate_limits.reset_at
      end
    returning request_count, reset_at
  )
  select
    upserted.request_count <= greatest(1, p_limit) as allowed,
    case
      when upserted.request_count > greatest(1, p_limit)
        then greatest(1, ceil(extract(epoch from (upserted.reset_at - now()))))::integer
      else 0
    end as retry_after_seconds
  from upserted;
$$;

revoke all on function public.check_admin_mutation_rate_limit(text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.check_admin_mutation_rate_limit(text, text, integer, integer)
  to service_role;

comment on table public.admin_mutation_rate_limits is
  'Shared fixed-window counters for admin mutations, one row per account; service role only.';
comment on function public.check_admin_mutation_rate_limit(text, text, integer, integer) is
  'Atomically increments the admin mutation counter and returns the rate-limit decision.';
