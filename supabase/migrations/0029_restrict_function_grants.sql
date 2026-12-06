-- ============================================================================
-- 0029 — Close anon execute on the internal and write-capable functions.
--
-- 0003 grants execute on every function in `public` to anon and authenticated,
-- and Postgres grants execute to PUBLIC by default, so re-creating a function
-- is enough to hand the public key a new capability. Two kinds of function
-- must not be reachable that way:
--
--   * expire_stale_listings() — SECURITY DEFINER, no arguments, no auth
--     check, and it writes: anyone with the anon key could force the sweep
--     whenever they liked. It is server/cron work, so it keeps service_role.
--   * the quota helpers count_listing_slots(), listing_limit_for() and
--     effective_plan() — they answer "how many slots and which plan does this
--     account have" for any uuid. They exist for the listing triggers, and a
--     trigger runs its function with the owner's privileges, so revoking the
--     client grants changes nothing there.
--   * get_showroom_license() — the license columns are restricted on
--     showrooms, so every call to this definer RPC hands back a document.
--     No client needs that: owner screens must read it through server code
--     holding the service key. It loses the PUBLIC, anon and authenticated
--     grants; the service_role grant from 0003 stays for that server read.
--
-- Also note: `service_role` is granted only where a server caller exists
-- (expire_stale_listings, for the cleanup job). The trigger bodies and the
-- license RPC need no grant to do their work.
--
-- The trigger functions are revoked from every client role too. PostgreSQL
-- refuses to run a trigger function directly ("trigger functions can only be
-- called as triggers"), and firing a trigger does not consult the firing
-- role's EXECUTE grant, so these grants were noise — but they made the ACL
-- look like the trigger bodies were callable API.
--
-- Kept executable for anon/authenticated on purpose: is_admin(), has_role(),
-- is_listing_public(), is_showroom_owner(), is_showroom_staff() (RLS policies
-- evaluate them as the requesting role) and search_listings() (public browse,
-- which re-filters with is_listing_public() itself).
-- ============================================================================

-- ── Server-only work ────────────────────────────────────────────────────────
revoke execute on function public.expire_stale_listings()
  from public, anon, authenticated;
grant execute on function public.expire_stale_listings() to service_role;

-- ── Quota helpers, used from the listing triggers only ──────────────────────
revoke execute on function public.count_listing_slots(uuid, uuid)
  from public, anon, authenticated;

revoke execute on function public.listing_limit_for(uuid, uuid)
  from public, anon, authenticated;

revoke execute on function public.effective_plan(uuid, uuid)
  from public, anon, authenticated;

-- ── License documents: server-only, no client role at all ──────────────────
revoke execute on function public.get_showroom_license(uuid)
  from public, anon, authenticated;

-- ── Trigger bodies ──────────────────────────────────────────────────────────
revoke execute on function public.enforce_listing_guard()
  from public, anon, authenticated;
revoke execute on function public.enforce_listing_lifecycle()
  from public, anon, authenticated;
revoke execute on function public.check_price_anomaly()
  from public, anon, authenticated;
revoke execute on function public.users_guard()
  from public, anon, authenticated;
revoke execute on function public.showrooms_guard()
  from public, anon, authenticated;
revoke execute on function public.subscriptions_guard()
  from public, anon, authenticated;
revoke execute on function public.messages_guard()
  from public, anon, authenticated;
revoke execute on function public.hide_on_abuse_threshold()
  from public, anon, authenticated;
revoke execute on function public.report_versions_immutable()
  from public, anon, authenticated;
revoke execute on function public.set_updated_at()
  from public, anon, authenticated;
