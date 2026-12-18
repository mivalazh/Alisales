-- ============================================================================
-- 0039 — Saved searches with alerts
--
-- A buyer saves a catalogue filter set (query + base path) under a name. The
-- notification feed derives a «new matching listing» item for every active
-- listing published after the search was saved, and publishing a listing sends
-- a best-effort push to buyers whose alert is on.
--
-- Each account only sees and changes its own rows; the service role reads all
-- alert-enabled rows for the publish fan-out.
-- ============================================================================

create table public.saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  query text not null check (char_length(query) between 1 and 600),
  path text not null default '/' check (path in ('/', '/cars', '/motorcycles', '/heavy', '/parts')),
  alerts boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index saved_searches_user_query_idx
  on public.saved_searches (user_id, path, query);
create index saved_searches_user_idx
  on public.saved_searches (user_id, created_at desc);
create index saved_searches_alerts_idx
  on public.saved_searches (created_at) where alerts;

alter table public.saved_searches enable row level security;

revoke all on public.saved_searches from anon, authenticated;
grant select, insert, update, delete on public.saved_searches to authenticated;
grant select, insert, update, delete on public.saved_searches to service_role;

create policy saved_searches_select_own on public.saved_searches
  for select to authenticated using (user_id = auth.uid());

create policy saved_searches_insert_own on public.saved_searches
  for insert to authenticated with check (user_id = auth.uid());

create policy saved_searches_update_own on public.saved_searches
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy saved_searches_delete_own on public.saved_searches
  for delete to authenticated using (user_id = auth.uid());

comment on table public.saved_searches is
  'Buyer-saved catalogue filter sets with alert preferences; alerts feed the bell and push fan-out on publish.';
