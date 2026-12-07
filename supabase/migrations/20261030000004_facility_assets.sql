-- Facility digital-twin asset metadata plus append-only inspection notes.
-- Seed data is generated from src/data/gnl1z_facility.geojson by
-- scripts/generate-facility-assets-seed.mjs and loaded via the configured seed.
-- The map-view center is not a control point; null geometries remain null.
--
-- ROLLBACK (manual/destructive; export and review facility data first):
-- begin;
-- drop trigger if exists facility_assets_updated_at on public.facility_assets;
-- drop function if exists public.set_facility_asset_updated_at();
-- drop table if exists public.facility_inspection_notes;
-- drop table if exists public.facility_assets;
-- commit;

begin;

create table if not exists public.facility_assets (
  asset_id             text primary key check (length(trim(asset_id)) > 0),
  name                 text not null,
  category             text not null check (category in (
                         'liquefaction', 'storage', 'utilities', 'piping',
                         'marine_jetty', 'admin_safety'
                       )),
  sheet_ref            text not null default '',
  height_m             numeric check (height_m is null or height_m >= 0),
  height_source        text not null default 'placeholder'
                         check (height_source in ('placeholder', 'drawing_verified')),
  capacity_value       numeric check (capacity_value is null or capacity_value >= 0),
  capacity_unit        text,
  service_description  text,
  dimensions           jsonb not null default '{}'::jsonb
                         check (jsonb_typeof(dimensions) = 'object'),
  geometry             jsonb
                         check (geometry is null or jsonb_typeof(geometry) = 'object'),
  geometry_source      text check (geometry_source is null or geometry_source in (
                         'surveyed_gps', 'cad_affine_derived',
                         'qgis_digitized_unverified', 'user_imported'
                       )),
  source_properties    jsonb not null default '{}'::jsonb
                         check (jsonb_typeof(source_properties) = 'object'),
  integrity_status     text not null default 'unknown'
                         check (integrity_status in (
                           'unknown', 'acceptable', 'monitor',
                           'repair_required', 'critical'
                         )),
  integrity_notes      text not null default '',
  user_metadata        jsonb not null default '{}'::jsonb
                         check (jsonb_typeof(user_metadata) = 'object'),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  updated_by           uuid references auth.users(id) on delete set null
);

comment on table public.facility_assets is
  'GNL1Z facility metadata and GIS geometry. Geometry stays NULL until defensible drawing-to-ground controls are available.';
comment on column public.facility_assets.height_m is
  'Display height in metres; consult height_source before treating it as an engineering dimension.';
comment on column public.facility_assets.dimensions is
  'Dimension object with per-value source/provenance; placeholder values are not engineering dimensions.';
comment on column public.facility_assets.geometry is
  'GeoJSON Geometry object in RFC 7946 WGS 84 coordinates, or SQL NULL while unresolved.';
comment on column public.facility_assets.source_properties is
  'Read-only source properties copied from the local facility GeoJSON seed.';
comment on column public.facility_assets.user_metadata is
  'Operator/user-provided JSON metadata; kept separate from seeded engineering/source fields.';

create table if not exists public.facility_inspection_notes (
  id                 uuid primary key default gen_random_uuid(),
  asset_id           text not null references public.facility_assets(asset_id) on update cascade on delete cascade,
  note               text not null check (length(trim(note)) > 0 and length(note) <= 10000),
  inspection_date    date,
  integrity_status   text check (integrity_status is null or integrity_status in (
                       'unknown', 'acceptable', 'monitor',
                       'repair_required', 'critical'
                     )),
  created_by         uuid not null default auth.uid() references auth.users(id) on delete restrict,
  created_at         timestamptz not null default now()
);

create index if not exists facility_inspection_notes_asset_created_idx
  on public.facility_inspection_notes (asset_id, created_at desc);

alter table public.facility_assets enable row level security;
alter table public.facility_inspection_notes enable row level security;

-- Default Supabase table grants are deliberately removed first. Only the
-- columns needed for audit edits are granted to authenticated browser users.
revoke all on public.facility_assets from anon, authenticated;
revoke all on public.facility_inspection_notes from anon, authenticated;
grant select on public.facility_assets to authenticated;
grant update (integrity_status, integrity_notes, user_metadata)
  on public.facility_assets to authenticated;
grant select, insert on public.facility_inspection_notes to authenticated;

create policy "facility_assets_read_authorized" on public.facility_assets
  for select to authenticated
  using (
    public.is_admin()
    or public.is_plant_user()
    or public.current_role_key() = 'auditor'
  );

create policy "facility_assets_update_plant_audit_fields" on public.facility_assets
  for update to authenticated
  using (public.is_admin() or public.is_plant_user())
  with check (public.is_admin() or public.is_plant_user());

create policy "facility_inspection_notes_read_authorized" on public.facility_inspection_notes
  for select to authenticated
  using (
    public.is_admin()
    or public.is_plant_user()
    or public.current_role_key() = 'auditor'
  );

create policy "facility_inspection_notes_insert_own" on public.facility_inspection_notes
  for insert to authenticated
  with check (
    (public.is_admin() or public.is_plant_user())
    and created_by = auth.uid()
  );

-- Inspection notes are append-only for browser clients. Administrators may
-- review them, but no authenticated role receives UPDATE or DELETE privileges.

create or replace function public.set_facility_asset_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

create trigger facility_assets_updated_at
  before update on public.facility_assets
  for each row execute function public.set_facility_asset_updated_at();

commit;
