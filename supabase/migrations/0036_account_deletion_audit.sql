-- ============================================================================
-- 0036 — Account deletion audit log
--
-- One row per completed account deletion. It records when the deletion
-- happened and how many objects were removed or reassigned, but never stores
-- an account id, phone number, storage path, name or provider message.
-- Service role only and append-only.
-- ============================================================================

create table if not exists public.account_deletion_audit (
  id uuid primary key default gen_random_uuid(),
  deleted_at timestamptz not null default now(),
  listings_deleted integer not null default 0 check (listings_deleted >= 0),
  vehicles_deleted integer not null default 0 check (vehicles_deleted >= 0),
  vehicles_reassigned integer not null default 0 check (vehicles_reassigned >= 0),
  media_files_deleted integer not null default 0 check (media_files_deleted >= 0),
  showrooms_deleted integer not null default 0 check (showrooms_deleted >= 0)
);

create index if not exists account_deletion_audit_deleted_at_idx
  on public.account_deletion_audit (deleted_at desc);

alter table public.account_deletion_audit enable row level security;

revoke all on public.account_deletion_audit from anon, authenticated, service_role;
grant select, insert on public.account_deletion_audit to service_role;

comment on table public.account_deletion_audit is
  'Audit log of completed account deletions: time and counts only, no personal data. Service role only.';
