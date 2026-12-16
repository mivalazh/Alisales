-- 0035 — Let account deletion preserve inspection reports and review records.
--
-- inspector_id and report_versions.created_by were NOT NULL ... ON DELETE RESTRICT,
-- so deleting an inspector or report author failed and retried forever. Reviewer
-- links on showrooms were also NO ACTION. Make these references nullable and
-- switch them to ON DELETE SET NULL: the login disappears, but the report,
-- version and showroom record (and its audit history) stay intact with a null
-- author/reviewer instead of being deleted.

alter table public.inspection_reports
  alter column inspector_id drop not null;

alter table public.report_versions
  alter column created_by drop not null;

-- Find the existing single-column foreign keys by table and column instead of
-- trusting a generated name, then replace them with ON DELETE SET NULL.
do $do$
declare
  target record;
  fk record;
begin
  for target in
    select * from (values
      ('inspection_reports', 'inspector_id'),
      ('report_versions', 'created_by'),
      ('showrooms', 'reviewed_by')
    ) as t(tbl, col)
  loop
    for fk in
      select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
      where con.contype = 'f'
        and nsp.nspname = 'public'
        and rel.relname = target.tbl
        and att.attname = target.col
        and array_length(con.conkey, 1) = 1
    loop
      execute format('alter table public.%I drop constraint %I', target.tbl, fk.conname);
    end loop;
  end loop;
end
$do$;

alter table public.inspection_reports
  add constraint inspection_reports_inspector_id_fkey
  foreign key (inspector_id) references public.users (id) on delete set null;

alter table public.report_versions
  add constraint report_versions_created_by_fkey
  foreign key (created_by) references public.users (id) on delete set null;

alter table public.showrooms
  add constraint showrooms_reviewed_by_fkey
  foreign key (reviewed_by) references public.users (id) on delete set null;

-- Allow account deletion to anonymize a report version's author without weakening
-- the append-only guarantee for report content.
create or replace function public.report_versions_immutable() returns trigger
language plpgsql as $fn$
begin
  if new.created_by is null
     and old.created_by is not null
     and new.id is not distinct from old.id
     and new.report_id is not distinct from old.report_id
     and new.version is not distinct from old.version
     and new.content is not distinct from old.content
     and new.content_hash is not distinct from old.content_hash
     and new.finalized is not distinct from old.finalized
     and new.created_at is not distinct from old.created_at then
    return new;
  end if;
  raise exception 'report_versions rows are immutable' using errcode = '42501';
end
$fn$;
