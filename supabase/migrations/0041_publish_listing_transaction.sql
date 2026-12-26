-- ============================================================================
-- 0041 — Publish a listing in one transaction
--
-- Publish used to insert the vehicle, listing, part details and photos in
-- separate calls and delete earlier rows when a later call failed. A failed
-- delete left orphan rows (or a half-written listing) behind.
--
-- This function does every insert in one PostgreSQL transaction. Any error at
-- any step rolls the whole publish back, so callers never need cleanup deletes.
-- ============================================================================

create or replace function public.publish_listing(p_payload jsonb)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_kind text := p_payload ->> 'kind';
  v_seller uuid := (p_payload ->> 'sellerId')::uuid;
  v_slug text := p_payload ->> 'slug';
  v_vehicle_id uuid;
  v_listing_id uuid;
begin
  if v_kind is null or v_kind not in ('vehicle', 'part') then
    raise exception 'invalid listing kind: %', coalesce(v_kind, 'null')
      using errcode = '22023';
  end if;

  if jsonb_typeof(p_payload -> v_kind) is distinct from 'object' then
    raise exception '% payload required', v_kind using errcode = '22023';
  end if;

  if v_kind = 'vehicle' then
    insert into public.vehicles (
      created_by,
      brand,
      model,
      trim,
      year,
      mileage_km,
      gearbox,
      fuel,
      color,
      condition,
      plate_type,
      category,
      body_type,
      engine_cc,
      bike_type,
      heavy_type,
      working_hours,
      third_party_insurance,
      third_party_months,
      body_insurance,
      body_months,
      paint_condition,
      chassis_condition,
      technical_inspection,
      is_journal_photo,
      inspection_sheet_url,
      inspection_note,
      vin
    )
    select
      v_seller,
      x.brand,
      x.model,
      x.trim,
      x.year,
      x.mileage_km,
      x.gearbox,
      x.fuel,
      x.color,
      x.condition,
      x.plate_type,
      x.category,
      x.body_type,
      x.engine_cc,
      x.bike_type,
      x.heavy_type,
      x.working_hours,
      x.third_party_insurance,
      x.third_party_months,
      x.body_insurance,
      x.body_months,
      x.paint_condition,
      x.chassis_condition,
      x.technical_inspection,
      x.is_journal_photo,
      x.inspection_sheet_url,
      x.inspection_note,
      x.vin
    from jsonb_to_record(p_payload -> 'vehicle') as x(
      brand text,
      model text,
      trim text,
      year int,
      mileage_km int,
      gearbox public.gearbox_type,
      fuel public.fuel_type,
      color public.color_slug,
      condition public.vehicle_condition,
      plate_type public.plate_type,
      category text,
      body_type text,
      engine_cc int,
      bike_type text,
      heavy_type text,
      working_hours int,
      third_party_insurance boolean,
      third_party_months smallint,
      body_insurance boolean,
      body_months smallint,
      paint_condition text,
      chassis_condition text,
      technical_inspection boolean,
      is_journal_photo boolean,
      inspection_sheet_url text,
      inspection_note text,
      vin text
    )
    returning id into v_vehicle_id;
  end if;

  insert into public.listings (
    slug,
    created_by,
    showroom_id,
    vehicle_id,
    kind,
    price_irr,
    city,
    description,
    state,
    allow_phone_reveal,
    published_at,
    expires_at
  )
  values (
    v_slug,
    v_seller,
    (p_payload ->> 'showroomId')::uuid,
    v_vehicle_id,
    v_kind,
    (p_payload ->> 'priceIRR')::bigint,
    p_payload ->> 'city',
    coalesce(p_payload ->> 'description', ''),
    'active',
    coalesce((p_payload ->> 'allowPhoneReveal')::boolean, false),
    (p_payload ->> 'publishedAt')::timestamptz,
    (p_payload ->> 'expiresAt')::timestamptz
  )
  returning id into v_listing_id;

  if v_kind = 'part' then
    insert into public.part_details (
      listing_id,
      category,
      title,
      origin,
      condition,
      part_number,
      compatibility,
      warranty
    )
    select
      v_listing_id,
      x.category,
      x.title,
      x.origin,
      x.condition,
      x.part_number,
      x.compatibility,
      x.warranty
    from jsonb_to_record(p_payload -> 'part') as x(
      category text,
      title text,
      origin text,
      condition text,
      part_number text,
      compatibility text,
      warranty text
    );
  end if;

  insert into public.listing_photos (
    listing_id,
    storage_path,
    position,
    mime,
    bytes,
    width,
    height
  )
  select
    v_listing_id,
    x.storage_path,
    x.position,
    x.mime,
    x.bytes,
    x.width,
    x.height
  from jsonb_to_recordset(coalesce(p_payload -> 'photos', '[]'::jsonb)) as x(
    storage_path text,
    position int,
    mime text,
    bytes int,
    width int,
    height int
  );

  return v_slug;
end
$fn$;

revoke all on function public.publish_listing(jsonb) from public, anon, authenticated;
grant execute on function public.publish_listing(jsonb) to service_role;

comment on function public.publish_listing(jsonb) is
  'Insert a listing with its vehicle or part details and photos in one transaction. Service role only.';
