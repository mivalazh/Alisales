-- ============================================================================
-- 0040 — Saved searches are save/reopen only
--
-- Saved searches save a named catalogue filter set and reopen it. Alerts were
-- dropped from the app, so remove the unused alerts column and its partial
-- index and correct the table comment. Do this in a new migration instead of
-- editing 0039 in place so deployed databases lose the stale column too.
-- ============================================================================

drop index if exists public.saved_searches_alerts_idx;
alter table public.saved_searches drop column if exists alerts;

comment on table public.saved_searches is
  'Buyer-saved catalogue filter sets that reopen a filtered search; no alert delivery.';
