-- ============================================================================
-- 0034 — Durable retry queue for account media cleanup
--
-- Account deletion now removes stored media before database rows. If a storage
-- delete fails, the objects that still need removal are saved here so a retry
-- worker can finish cleanup even after the signed-in user retries or stops.
--
-- One row is one object in an owned bucket. No account id, phone number or
-- provider message is stored: the object path is the storage key needed to
-- delete it, and `last_error` is a fixed reason code. Service role only.
-- ============================================================================

create table if not exists public.account_media_cleanup (
  id uuid primary key default gen_random_uuid(),
  bucket text not null
    check (bucket in ('profile-media', 'story-media', 'photos', 'listing-photos', 'showroom-licenses')),
  path text not null check (char_length(path) between 1 and 1024),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  last_error text not null default 'storage_delete_failed',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bucket, path)
);

create index if not exists account_media_cleanup_due_idx
  on public.account_media_cleanup (next_attempt_at);

alter table public.account_media_cleanup enable row level security;

revoke all on public.account_media_cleanup from anon, authenticated;
grant select, insert, update, delete on public.account_media_cleanup to service_role;

comment on table public.account_media_cleanup is
  'Retry queue of stored objects still to delete after an account deletion storage failure. Service role only.';
comment on column public.account_media_cleanup.path is
  'Storage object key inside the bucket. Required to delete the object; never log it.';
comment on column public.account_media_cleanup.last_error is
  'Fixed reason code such as storage_delete_failed; never a provider error message.';
