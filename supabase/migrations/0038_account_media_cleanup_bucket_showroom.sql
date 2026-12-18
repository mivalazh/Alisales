-- ============================================================================
-- 0038 — Widen account_media_cleanup bucket check for showroom licences
--
-- Migration 0034 originally allowed only profile, story, photo and listing-photo
-- buckets. Showroom licence files were added to account deletion cleanup later,
-- so deployed databases that already ran 0034 need the check widened. This
-- migration does that without editing 0034 in place.
-- ============================================================================

alter table public.account_media_cleanup
  drop constraint if exists account_media_cleanup_bucket_check;

alter table public.account_media_cleanup
  add constraint account_media_cleanup_bucket_check
  check (bucket in ('profile-media', 'story-media', 'photos', 'listing-photos', 'showroom-licenses'));
