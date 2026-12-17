-- ============================================================================
-- 0037 — Lease queued media cleanup rows during retry runs
--
-- A scheduled workflow and a manual run could read the same due rows and
-- delete the same objects twice. Rows now carry a short lease and an owner
-- token. Claiming is one atomic statement with FOR UPDATE SKIP LOCKED, so two
-- runners never receive the same row. A crashed runner's lease expires and a
-- later run can claim its rows again.
-- ============================================================================

alter table public.account_media_cleanup
  add column if not exists locked_until timestamptz,
  add column if not exists lock_token uuid;

create index if not exists account_media_cleanup_claim_idx
  on public.account_media_cleanup (next_attempt_at)
  where locked_until is null;

create or replace function public.claim_account_media_cleanup(
  p_limit integer,
  p_now timestamptz,
  p_lease_seconds integer,
  p_token uuid
)
returns table (id uuid, bucket text, path text, attempts integer)
language sql
security definer
set search_path = public
as $$
  with due as (
    select c.id
    from public.account_media_cleanup c
    where c.next_attempt_at <= p_now
      and (c.locked_until is null or c.locked_until <= p_now)
    order by c.next_attempt_at asc, c.id asc
    limit greatest(1, least(coalesce(p_limit, 100), 500))
    for update skip locked
  )
  update public.account_media_cleanup c
  set locked_until = p_now + make_interval(secs => greatest(1, p_lease_seconds)),
      lock_token = p_token,
      updated_at = p_now
  from due
  where c.id = due.id
  returning c.id, c.bucket, c.path, c.attempts;
$$;

revoke all on function public.claim_account_media_cleanup(integer, timestamptz, integer, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_account_media_cleanup(integer, timestamptz, integer, uuid)
  to service_role;

comment on function public.claim_account_media_cleanup(integer, timestamptz, integer, uuid) is
  'Atomically lease due account media cleanup rows to one retry runner. Service role only.';
