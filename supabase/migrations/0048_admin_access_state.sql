-- ============================================================================
-- 0048 — Admin access generation
--
-- One service-role-only row records the last observed admin allow-list
-- fingerprint and a monotonic generation. A change to ADMIN_PHONES advances
-- the generation, so a binding issued before a removal stays invalid after the
-- same phone is added again. The admin login flow must issue a fresh binding.
-- ============================================================================

create table if not exists public.admin_access_state (
  singleton boolean primary key default true check (singleton),
  fingerprint text not null,
  generation bigint not null default 1 check (generation > 0)
);

alter table public.admin_access_state enable row level security;

revoke all on public.admin_access_state from anon, authenticated, service_role;
grant select, insert, update on public.admin_access_state to service_role;

comment on table public.admin_access_state is
  'Last observed admin allow-list fingerprint and generation; service role only.';
