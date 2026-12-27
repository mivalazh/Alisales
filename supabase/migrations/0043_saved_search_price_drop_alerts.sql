-- ============================================================================
-- 0043 — Alert saved searches when a matching listing drops its price.
--
-- A publish alert is one row per saved search + listing (listing_event_id
-- null). A price drop records the listing_events row that caused it, so later
-- drops on the same listing can each alert once. The unique constraint treats
-- null event ids as equal, keeping publish retries idempotent too.
-- ============================================================================

alter table public.saved_search_matches
  add column if not exists listing_event_id uuid references public.listing_events (id) on delete cascade,
  add column if not exists previous_price_irr bigint,
  add column if not exists price_irr bigint,
  drop constraint if exists saved_search_matches_saved_search_id_listing_id_key;

alter table public.saved_search_matches
  add constraint saved_search_matches_alert_unique
  unique nulls not distinct (saved_search_id, listing_id, listing_event_id);

alter table public.saved_search_matches
  add constraint saved_search_matches_price_drop_check
  check (
    (listing_event_id is null and previous_price_irr is null and price_irr is null)
    or (
      listing_event_id is not null
      and previous_price_irr is not null
      and price_irr is not null
      and previous_price_irr > price_irr
    )
  );
