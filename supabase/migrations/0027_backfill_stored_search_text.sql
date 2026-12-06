-- ============================================================================
-- 0027 — Recompute the stored search copies through the 0026 folding.
--
-- The `*_search` columns are `generated always as (...) stored`: the value is
-- folded when the row is written, and PostgreSQL does not re-evaluate it when
-- the function body behind the expression changes. Rows written before 0026
-- therefore still carry the older copy — «Mercedes"Benz» kept its quote,
-- «50%» kept its percent — so once the query side folds those away (0026), a
-- quoted or punctuated query matches a new listing and misses an old one.
--
-- A stored generated column is recomputed whenever a column its expression
-- reads is in the UPDATE's target list, so assigning each base column to
-- itself refreshes every copy. The user triggers are off for the duration:
-- a backfill must not move `updated_at`, re-run the listing guards, or write
-- notification history. (PostgreSQL 17's `SET EXPRESSION` would do it as DDL,
-- but this project is provisioned on 16.)
-- ============================================================================

alter table public.vehicles disable trigger user;
update public.vehicles set model = model, trim = trim, brand = brand;
alter table public.vehicles enable trigger user;

alter table public.listings disable trigger user;
update public.listings set description = description;
alter table public.listings enable trigger user;

alter table public.part_details disable trigger user;
update public.part_details set title = title;
alter table public.part_details enable trigger user;
