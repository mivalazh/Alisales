-- ============================================================================
-- 0045 — Customer-facing reference code for inspection bookings
--
-- Every booking gets a short, readable reference code. It is generated when
-- the booking is inserted, sent in the customer confirmation SMS, and shown
-- on the booking success screen. Existing rows are backfilled from their UUID.
-- ============================================================================

alter table public.inspection_bookings
  add column if not exists reference_code text;

update public.inspection_bookings
set reference_code = 'INS-'
  || upper(substr(replace(id::text, '-', ''), 1, 4))
  || '-'
  || upper(substr(replace(id::text, '-', ''), 5, 4))
where reference_code is null;

alter table public.inspection_bookings
  alter column reference_code set default (
    'INS-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4))
    || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4))
  );

alter table public.inspection_bookings
  alter column reference_code set not null;

alter table public.inspection_bookings
  drop constraint if exists inspection_bookings_reference_code_key;
alter table public.inspection_bookings
  add constraint inspection_bookings_reference_code_key unique (reference_code);

alter table public.inspection_bookings
  drop constraint if exists inspection_bookings_reference_code_check;
alter table public.inspection_bookings
  add constraint inspection_bookings_reference_code_check
  check (reference_code ~ '^INS-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$');

comment on column public.inspection_bookings.reference_code is
  'Customer-facing inspection booking reference code, e.g. INS-7K3M-9Q2X.';
