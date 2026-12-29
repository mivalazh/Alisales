-- ============================================================================
-- 0046 — Failed customer booking-confirmation SMS records
--
-- A booking is saved before its confirmation SMS is attempted. When that SMS
-- is not delivered, keep a summary-only row so the owner can retry it from
-- /admin/monitoring. Only the service role can read or write these rows; the
-- payload and phone stay on the server and the browser sends only the row id.
-- ============================================================================

create table if not exists public.booking_confirmation_failures (
  id uuid primary key default gen_random_uuid(),
  booking_id text not null unique,
  phone text not null check (phone ~ '^09[0-9]{9}$'),
  payload jsonb not null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  attempts integer not null default 1 check (attempts >= 1),
  claim_id text not null default '',
  last_error text,
  last_attempt_at timestamptz not null default now(),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists booking_confirmation_failures_open_idx
  on public.booking_confirmation_failures (created_at desc)
  where status = 'open';

alter table public.booking_confirmation_failures enable row level security;

revoke all on public.booking_confirmation_failures from anon, authenticated;
grant select, insert, update, delete on public.booking_confirmation_failures to service_role;

create policy booking_confirmation_failures_service_role
  on public.booking_confirmation_failures
  for all to service_role using (true) with check (true);

comment on table public.booking_confirmation_failures is
  'Failed customer booking-confirmation SMS rows for retry from admin monitoring.';
