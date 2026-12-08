# Facility asset persistence (Supabase)

The `/geo` page can read the local facility starter without Supabase and uses the same file upload path for offline GeoJSON. When the app has a configured Supabase client and the signed-in user can read `facility_assets`, database records overlay the starter by `asset_id`. Audit-status/notes, user metadata, and append-only inspection notes are then written through the authenticated client. Read or write failures leave the local GeoJSON usable and are shown as a persistence status, not silently treated as a successful save.

## Schema and safeguards

- `supabase/migrations/20261030000004_facility_assets.sql` creates `facility_assets` and `facility_inspection_notes`.
- Seeded source fields (identity, drawing reference, height source, dimensions, capacity/service fields, geometry, and source properties) are distinct from editable `integrity_status`, `integrity_notes`, and `user_metadata`.
- Browser updates have SQL column-level grants for only those audit fields. Inspection notes are append-only for client roles. RLS limits reads to authenticated plant users/administrators/auditors and writes to plant users/administrators.
- Geometry is stored as a GeoJSON Geometry in `geometry`, or SQL `NULL` while unresolved. The supplied map-view center is never seeded as an asset coordinate. `cad_affine_derived` is an allowed provenance value but is not assigned without controls and manually selected vector paths.
- Missing capacity and service descriptions remain `NULL`. The starter's display-only heights retain `height_source = 'placeholder'`; the four explicitly noted 15 m tower values retain `drawing_verified`.

## Local seed workflow

The configured seed path is `supabase/seed/facility_assets.sql`. Regenerate it after editing the source GeoJSON:

```bash
node scripts/generate-facility-assets-seed.mjs
```

The generated SQL inserts each asset and uses `ON CONFLICT (asset_id) DO NOTHING`, so repeat runs do not overwrite database edits, inspection statuses, geometry, or user metadata.

For a disposable local Supabase stack, `supabase db reset` applies migrations and the configured seed. For a remote environment, first verify the explicit project link and migration plan; apply the migration with the Supabase CLI, then apply the seed with the operator's normal secured PostgreSQL connection, for example:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/seed/facility_assets.sql
```

Do not put database credentials or service-role keys in the browser bundle or this repository. The session's Supabase connector is disabled, so this repository work has not inspected or modified any live Supabase project; live migration/RLS verification remains pending.
