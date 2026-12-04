-- ============================================================================
-- 0025 — Browser push subscriptions.
--
-- The in-app bell only exists while a tab is open. A chat message or a support
-- reply should reach the account's phone even when nothing is open, so each
-- browser registers its Push API subscription here:
--
--   endpoint  the push service URL the browser handed out (globally unique)
--   p256dh    the browser's ECDH public key (payload encryption)
--   auth      the 16-byte authentication secret for the same subscription
--
-- One account may have several rows (phone, laptop); one endpoint belongs to
-- exactly one account, so signing in on a shared browser re-points that row.
-- Service-role only: the browser writes through `/api/push/subscribe`, never
-- straight to the table.
-- ============================================================================

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

revoke all on public.push_subscriptions from anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

comment on table public.push_subscriptions is
  'Web Push subscriptions per account (0025); written by /api/push/subscribe, read by the push sender.';
