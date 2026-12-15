-- ============================================================================
-- 0033 — Support contact verification flag
--
-- A guest ticket's contact is recoverable by contact only when it was verified
-- or when the ticket predates the recovery cutoff. Store one verified flag on
-- the ticket so the read path can tell verified contacts from typed ones.
-- Service-role only, like the rest of support_requests.
-- ============================================================================

alter table public.support_requests
  add column if not exists contact_verified boolean not null default false;

comment on column public.support_requests.contact_verified is
  'True when the ticket contact was verified; unverified rows use code or claim link.';
