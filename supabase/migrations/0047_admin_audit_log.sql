-- ============================================================================
-- 0047 — Admin moderation and support audit log
--
-- One append-only row per successful owner action. Stores who did it, what row
-- it touched, and the before/after values. Service role only; no client reads
-- or writes. Actor ids are text so the log survives later account removal.
-- ============================================================================

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  actor_id text not null,
  actor_phone text,
  action text not null,
  target_type text not null,
  target_id text not null,
  before_state jsonb,
  after_state jsonb
);

create index if not exists admin_audit_log_created_at_idx
  on public.admin_audit_log (created_at desc);

alter table public.admin_audit_log enable row level security;

revoke all on public.admin_audit_log from anon, authenticated, service_role;
grant select, insert on public.admin_audit_log to service_role;

comment on table public.admin_audit_log is
  'Append-only audit log of admin moderation and support actions: actor, target and before/after values. Service role only.';
