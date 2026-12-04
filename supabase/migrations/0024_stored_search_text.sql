-- ============================================================================
-- 0024 — Store the folded search text with every listing.
--
-- 0023 folded both sides of the comparison at read time. That finds the car,
-- but every row pays for the folding on every search, and the normal form is
-- only implicit. This migration keeps a normalized copy next to the text the
-- seller typed:
--
--   vehicles.model_search        «پژو ۲۰۶» / «پژو 206»  → «پژو 206»
--   vehicles.trim_search         «VXR ‌»                → «vxr»
--   vehicles.brand_search        the brand slug, folded
--   listings.description_search  the full description, folded
--   part_details.title_search    a part's title, folded
--
-- The columns are `generated always as (...) stored`, so write time is the
-- database's own insert/update path: the app, the seeds and the admin tooling
-- all get the folded text without knowing about it, and existing rows are
-- filled by the same statement. The original columns stay untouched, so the
-- seller's spelling is still what the page shows — only search sees the copy.
--
-- `search_listings` then compares the stored copy against
-- `normalize_search(query)`: one side folded once at write time, the other
-- folded once per request, instead of both sides per row.
-- ============================================================================

alter table public.vehicles
  add column if not exists model_search text
    generated always as (public.normalize_search(model)) stored,
  add column if not exists trim_search text
    generated always as (public.normalize_search(trim)) stored,
  add column if not exists brand_search text
    generated always as (public.normalize_search(brand)) stored;

alter table public.listings
  add column if not exists description_search text
    generated always as (public.normalize_search(description)) stored;

alter table public.part_details
  add column if not exists title_search text
    generated always as (public.normalize_search(title)) stored;

comment on column public.vehicles.model_search is
  'Folded model for search (0024); display keeps vehicles.model as typed.';
comment on column public.listings.description_search is
  'Folded description for search (0024); display keeps the original text.';
comment on column public.part_details.title_search is
  'Folded part title for search (0024); display keeps the original title.';

-- Same view as 0019 plus the folded columns at the end (CREATE OR REPLACE
-- VIEW may only append columns). A part has no vehicle, so its title is the
-- model, exactly like the `model` column above.
create or replace view public.listing_cards with (security_invoker = on) as
select
  l.id,
  l.slug,
  l.created_by as seller_id,
  l.price_irr,
  l.city,
  l.description,
  l.state,
  l.featured,
  l.published_at,
  l.created_at,
  l.allow_phone_reveal,
  l.price_anomaly,
  l.report_id,
  (l.report_id is not null) as has_report,
  coalesce(v.brand, '') as brand,
  coalesce(v.model, pd.title, '') as model,
  v.trim,
  coalesce(v.year, 0) as year,
  coalesce(v.mileage_km, 0) as mileage_km,
  coalesce(v.gearbox, 'automatic') as gearbox,
  coalesce(v.fuel, 'petrol') as fuel,
  coalesce(v.color, 'white') as color,
  coalesce(v.condition, 'used') as condition,
  coalesce(v.plate_type, 'unplated') as plate_type,
  cover.storage_path as cover_photo_path,
  coalesce(ep.search_priority, 0) as search_priority,
  s.name as showroom_name,
  s.slug as showroom_slug,
  s.is_verified as showroom_verified,
  l.kind,
  pd.title as part_title,
  pd.category as part_category,
  pd.origin as part_origin,
  pd.condition as part_condition,
  pd.part_number as part_number,
  pd.compatibility as part_compatibility,
  pd.warranty as part_warranty,
  v.category,
  v.body_type,
  v.engine_cc,
  v.bike_type,
  v.heavy_type,
  v.working_hours,
  v.third_party_insurance,
  v.third_party_months,
  v.body_insurance,
  v.body_months,
  v.paint_condition,
  v.chassis_condition,
  v.technical_inspection,
  v.is_journal_photo,
  v.inspection_sheet_url,
  v.inspection_note,
  cover.bucket as cover_photo_bucket,
  -- New in 0024: the folded search copy.
  coalesce(v.model_search, pd.title_search, '') as model_search,
  coalesce(v.trim_search, '') as trim_search,
  coalesce(v.brand_search, '') as brand_search,
  coalesce(l.description_search, '') as description_search
from public.listings l
left join public.vehicles v on v.id = l.vehicle_id
left join public.part_details pd on pd.listing_id = l.id
left join public.showrooms s on s.id = l.showroom_id
left join lateral (
  select pl.search_priority
  from public.subscriptions sub
  join public.subscription_plans pl on pl.id = sub.plan_id
  where sub.showroom_id = l.showroom_id
    and sub.status = 'active' and sub.period_end > now() and pl.is_active
  order by pl.search_priority desc
  limit 1
) ep on true
left join lateral (
  select lp.storage_path, lp.bucket
  from public.listing_photos lp
  where lp.listing_id = l.id
  order by lp.position
  limit 1
) cover on true;

create or replace function public.search_listings(
  p_filters jsonb default '{}'::jsonb,
  p_limit int default 24,
  p_offset int default 0
) returns setof public.listing_cards
language plpgsql stable security definer set search_path = public, pg_temp as $fn$
declare
  v_brand text := nullif(p_filters ->> 'brand', '');
  v_model text := nullif(p_filters ->> 'model', '');
  v_trim text := nullif(p_filters ->> 'trim', '');
  v_year_from int := nullif(p_filters ->> 'yearFrom', '')::int;
  v_year_to int := nullif(p_filters ->> 'yearTo', '')::int;
  v_price_from bigint := nullif(p_filters ->> 'priceFrom', '')::bigint;
  v_price_to bigint := nullif(p_filters ->> 'priceTo', '')::bigint;
  v_mileage_min int := nullif(p_filters ->> 'mileageMin', '')::int;
  v_mileage_max int := nullif(p_filters ->> 'mileageMax', '')::int;
  v_gearbox text := nullif(p_filters ->> 'gearbox', '');
  v_fuel text := nullif(p_filters ->> 'fuel', '');
  v_plate text := nullif(p_filters ->> 'plateType', '');
  v_condition text := nullif(p_filters ->> 'condition', '');
  v_city text := nullif(p_filters ->> 'city', '');
  v_body text := nullif(p_filters ->> 'bodyType', '');
  v_category text := nullif(p_filters ->> 'category', '');
  v_bike text := nullif(p_filters ->> 'bikeType', '');
  v_heavy text := nullif(p_filters ->> 'heavyType', '');
  v_engine_min int := nullif(p_filters ->> 'engineCcMin', '')::int;
  v_engine_max int := nullif(p_filters ->> 'engineCcMax', '')::int;
  v_hours_max int := nullif(p_filters ->> 'workingHoursMax', '')::int;
  v_insurance text := nullif(p_filters ->> 'insurance', '');
  v_paint text := nullif(p_filters ->> 'paintCondition', '');
  v_chassis text := nullif(p_filters ->> 'chassisCondition', '');
  v_inspection text := nullif(p_filters ->> 'technicalInspection', '');
  v_has_report boolean := case when (p_filters ->> 'hasReport') = 'true' then true else null end;
  v_q text := public.normalize_search(nullif(p_filters ->> 'q', ''));
  v_kish boolean := coalesce((p_filters ->> 'kishOnly')::boolean, false);
begin
  return query
  select c.*
  from public.listing_cards c
  where public.is_listing_public(c.id)
    and (not v_kish or c.city = 'kish')
    and (v_brand is null or c.brand = any (string_to_array(v_brand, ',')))
    -- Model and trim compare the folded copy written with the row; the query
    -- side is folded once here.
    and (v_model is null
         or c.model_search like '%' || public.normalize_search(v_model) || '%')
    and (v_trim is null
         or c.trim_search like '%' || public.normalize_search(v_trim) || '%')
    and (v_year_from is null or c.year >= v_year_from)
    and (v_year_to is null or c.year <= v_year_to)
    and (v_price_from is null or c.price_irr >= v_price_from)
    and (v_price_to is null or c.price_irr <= v_price_to)
    and (v_mileage_min is null or c.mileage_km >= v_mileage_min)
    and (v_mileage_max is null or c.mileage_km <= v_mileage_max)
    and (v_gearbox is null or c.gearbox::text = any (string_to_array(v_gearbox, ',')))
    and (v_fuel is null or c.fuel::text = any (string_to_array(v_fuel, ',')))
    and (v_plate is null or c.plate_type::text = any (string_to_array(v_plate, ',')))
    and (v_condition is null or c.condition::text = any (string_to_array(v_condition, ',')))
    and (v_city is null or c.city = any (string_to_array(v_city, ',')))
    -- Category scope: a part has no category, so it never matches a page.
    and (v_category is null or c.category = v_category)
    and (v_body is null or c.body_type = any (string_to_array(v_body, ',')))
    -- Category-specific blocks only constrain their own category, exactly like
    -- the client predicate: a stale bike filter can never empty a car search.
    and (v_bike is null
         or c.category is distinct from 'motorcycle'
         or c.bike_type = any (string_to_array(v_bike, ',')))
    and (v_heavy is null
         or c.category is distinct from 'heavy'
         or c.heavy_type = any (string_to_array(v_heavy, ',')))
    -- Electric bikes have no displacement; like the client predicate they rank
    -- as 0 cc in a range filter instead of vanishing as unknown.
    and (v_engine_min is null
         or c.category is distinct from 'motorcycle'
         or coalesce(c.engine_cc, 0) >= v_engine_min)
    and (v_engine_max is null
         or c.category is distinct from 'motorcycle'
         or coalesce(c.engine_cc, 0) <= v_engine_max)
    and (v_hours_max is null
         or c.category is distinct from 'heavy'
         or coalesce(c.working_hours, 0) <= v_hours_max)
    and (v_insurance is null
         or not ('third_party' = any (string_to_array(v_insurance, ',')))
         or c.third_party_insurance is true)
    and (v_insurance is null
         or not ('body' = any (string_to_array(v_insurance, ',')))
         or c.body_insurance is true)
    and (v_paint is null or c.paint_condition = any (string_to_array(v_paint, ',')))
    and (v_chassis is null or c.chassis_condition = any (string_to_array(v_chassis, ',')))
    and (v_inspection is null
         or (v_inspection = 'yes' and c.technical_inspection is true)
         or (v_inspection = 'no' and c.technical_inspection is false))
    and (v_has_report is null or (v_has_report and c.has_report))
    and (v_q is null
         or c.model_search like '%' || v_q || '%'
         or c.description_search like '%' || v_q || '%'
         or c.brand_search like '%' || v_q || '%')
  order by (c.state = 'sold') asc,
           c.featured desc nulls last,
           c.search_priority desc,
           c.published_at desc nulls last,
           c.created_at desc,
           c.id desc
  limit greatest(1, least(p_limit, 100))
  offset greatest(0, p_offset);
end
$fn$;

comment on function public.search_listings(jsonb, int, int) is
  'Public catalogue search — the single filter implementation for web and mobile (category/specs since 0014, fuel since 0017, folded search copy since 0023/0024).';
