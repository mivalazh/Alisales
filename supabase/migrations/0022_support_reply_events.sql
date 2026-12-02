-- ============================================================================
-- 0022 — Stored support reply events
--
-- 0021 made a ticket a thread, but a reply only existed inside that thread: a
-- seller who did not reopen /support never learned it had arrived. Every admin
-- reply now writes one row here, so the header bell and the inbox dot can show
-- it from a durable event instead of polling the conversation.
--
-- The unread marker is not a column: an event is unread while its id is missing
-- from `notification_reads.read_items` (0020), the same list the bell writes.
-- Opening a thread appends that ticket's event ids, which clears the badge and
-- the row dot together on every device.
--
-- Service-role only, like every other support table.
-- ============================================================================

create table if not exists public.support_events (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_requests (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  code text not null default '',
  subject text not null default '',
  preview text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists support_events_user_idx
  on public.support_events (user_id, created_at desc);

alter table public.support_events enable row level security;

revoke all on public.support_events from anon, authenticated;
grant select, insert, update, delete on public.support_events to service_role;

comment on table public.support_events is
  'One stored event per support reply; read state lives in notification_reads.read_items.';
