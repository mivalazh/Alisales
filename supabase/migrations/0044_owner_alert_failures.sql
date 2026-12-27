-- ============================================================================
-- 0044 — Durable failed owner-alert records with a retry path
--
-- Owner email and SMS alerts are best-effort after the ticket/booking insert.
-- When a configured channel fails, the summary-only notification is stored
-- here so the owner can see it on /admin/monitoring and retry it safely.
-- Only the service role can read or write these rows. The retry action reads
-- the payload on the server; clients send only the row id.
-- ============================================================================

create table if not exists public.owner_alert_failures (
  id uuid primary key default gen_random_uuid(),
  notification_kind text not null check (notification_kind in ('ticket', 'booking')),
  notification_id text not null,
  channel text not null check (channel in ('email', 'sms')),
  payload jsonb not null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  attempts integer not null default 1 check (attempts >= 1),
  claim_id text not null default '',
  last_error text,
  last_attempt_at timestamptz not null default now(),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (notification_kind, notification_id, channel)
);

create index if not exists owner_alert_failures_open_idx
  on public.owner_alert_failures (created_at desc)
  where status = 'open';

alter table public.owner_alert_failures enable row level security;

revoke all on public.owner_alert_failures from anon, authenticated;
grant select, insert, update, delete on public.owner_alert_failures to service_role;

create policy owner_alert_failures_service_role on public.owner_alert_failures
  for all to service_role using (true) with check (true);

comment on table public.owner_alert_failures is
  'Summary-only owner alert failures for retry from the admin monitoring page.';
