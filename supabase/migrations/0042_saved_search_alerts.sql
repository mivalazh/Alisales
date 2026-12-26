-- ============================================================================
-- 0042 — Saved-search alerts: opt-in channel and durable match rows
--
-- Each saved search chooses its own alert channel:
--   off — save/reopen only (default)
--   app — a new-matching-listing item in the bell, plus best-effort push
--   sms — one best-effort SMS through the configured SMS provider
--
-- A match row records which search a newly published listing matched. The
-- unique pair makes publish retries idempotent: only the first insert sends a
-- push or SMS, and the bell reads the app-channel rows for the account.
-- ============================================================================

alter table public.saved_searches
  add column if not exists alert_channel text not null default 'off';
alter table public.saved_searches
  drop constraint if exists saved_searches_alert_channel_check;
alter table public.saved_searches
  add constraint saved_searches_alert_channel_check
  check (alert_channel in ('off', 'app', 'sms'));

create index if not exists saved_searches_alert_channel_idx
  on public.saved_searches (alert_channel) where alert_channel <> 'off';

comment on column public.saved_searches.alert_channel is
  'Opt-in alert channel for new matching listings: off (default), app or sms.';

create table if not exists public.saved_search_matches (
  id uuid primary key default gen_random_uuid(),
  saved_search_id uuid not null references public.saved_searches (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  listing_id uuid not null references public.listings (id) on delete cascade,
  channel text not null check (channel in ('app', 'sms')),
  created_at timestamptz not null default now(),
  unique (saved_search_id, listing_id)
);

create index if not exists saved_search_matches_user_idx
  on public.saved_search_matches (user_id, created_at desc);
create index if not exists saved_search_matches_listing_idx
  on public.saved_search_matches (listing_id);

alter table public.saved_search_matches enable row level security;

revoke all on public.saved_search_matches from anon, authenticated;
grant select, insert, delete on public.saved_search_matches to service_role;

create policy saved_search_matches_service_role on public.saved_search_matches
  for all to service_role using (true) with check (true);

comment on table public.saved_search_matches is
  'New listings that matched a saved search. Service-role writes only; app-channel rows feed the bell and every row prevents a duplicate SMS/push on publish retry.';
