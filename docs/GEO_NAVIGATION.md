# GNL1Z Geographic Navigation

Route: `/geo` · Navigation label: **Geo Navigation**

## What the page does

- Opens at **35.807734, -0.266063**, zoom **15.21**, copied from the GeoLibre link supplied for this request. This is a user-provided map reference point, not a surveyed plant datum.
- Shows an interactive OpenStreetMap raster basemap (pan, zoom, map click) using MapLibre GL JS. Decimal latitude/longitude can be entered directly; the page does not send searches to a geocoder.
- A click or coordinate search creates a temporary pin labelled as unverified and not associated with an asset. **Share view** copies a deep link containing the current center, zoom, optional temporary pin, and 3D setting.
- Optionally loads an RFC 7946 WGS 84 GeoJSON `FeatureCollection` from a local file (10 MB / 50,000-feature limit) to render user-supplied geometries. The app requires longitude/latitude coordinate order, rejects legacy CRS declarations and out-of-range coordinates, does not reproject, and additionally rejects duplicate IDs in a facility-asset GeoJSON. The file stays in browser memory for the session, is never uploaded or saved, and can be removed. Clicking a feature shows its local properties without matching it to the asset register.
- Shows the bundled 108-row candidate facility directory offline and overlays Supabase `facility_assets` rows by stable asset ID when the authenticated client is configured. Audit status/summary and append-only inspection notes use RLS-protected writes; local-file audit edits remain session-only. A height-source filter separates drawing-verified from placeholder values, and facility camera presets remain disabled until their target features have geometry.
- **3D terrain** enables regional elevation relief and map tilt. A separate procedural Three.js layer can render schematic LNG tank, storage flare, and lattice-tower models only when their asset features contain valid WGS 84 geometry. Its footprint scale is illustrative; placeholder heights stay flagged. No model is placed at the map-view center.
- Provides outbound links to GeoLibre and OpenStreetMap for comparison. It does not scrape, frame, or combine the rendered interfaces of unrelated map websites.

## Data sources and privacy

| Layer | Source | Limitation |
|---|---|---|
| Basemap | OpenStreetMap raster tiles (`tile.openstreetmap.org`) | General orientation; not an approved site plan or asset-location record |
| Optional terrain | AWS Open Data Terrarium elevation tiles | Regional relief only; not survey-grade and not a facility model |
| Site marker | The user-supplied GeoLibre URL | Marker placement has not been independently checked |
| Facility asset directory | Bundled candidate GeoJSON; optional `facility_assets` Supabase rows when configured | The current 108-feature starter has null geometry. A local RFC 7946 WGS 84 facility GeoJSON can still be loaded as an offline/session fallback; imported/server geometry is not automatically survey-certified |
| Audit status and inspection notes | Supabase `facility_assets` / `facility_inspection_notes` when configured | Authenticated writes are RLS/column-grant restricted; otherwise edits remain session-only |

Map tiles are requested from the corresponding external providers for the visible area, so they can infer the viewport. The page does not use a geocoder or browser geolocation. When Supabase is configured, `/geo` reads facility metadata and writes audit fields/inspection notes through the authenticated client; the bundled data and local GeoJSON upload continue to work if Supabase is not configured or is unavailable. A specific selected pin is passed to GeoLibre/OpenStreetMap only when the user chooses an external link. Facility GeoJSON and properties are not sent to map-tile providers. Do not treat the basemap as a source of engineering evidence.

The basemap works best online. External tiles are not bulk-downloaded, cached for offline use, or redistributed. The local facility starter/upload remains available offline, but server-backed edits require Supabase access. OpenStreetMap attribution is displayed in the map controls.

## Precision and engineering boundary

Six decimal places describe numeric coordinate resolution, **not positional accuracy**. The reference was copied from a URL; it is not evidence of the plant boundary, an entrance, a structure, or an equipment location. Map zoom and 3D tilt do not improve the underlying survey accuracy. The page must not be used for field navigation, work permits, isolation, lifting, emergency response, or operational decisions.

There is no engineer-approved 3D GNL1Z model in the project data. No equipment markers, plant boundary polygons, road routes, pipeline traces, or unit locations are fabricated from the P&IDs, equipment register, photographs, or raster pixels.

## What is needed for survey-grade plant navigation

The page accepts a local GeoJSON layer for visualisation, but does not validate a survey certificate, resolve coordinate transformations, or certify feature accuracy. A production GIS release should carry, at minimum:

1. An approved coordinate reference system and datum (including transformation provenance if the source is not WGS 84).
2. Surveyed control points and an approved plant boundary / as-built base plan.
3. Asset locations tied to stable equipment tags, with measured accuracy, source record, survey date, revision, and responsible verifier.
4. A controlled data classification, access policy, and an offline/online tile plan approved for the site.

Until those inputs exist and are reviewed, the built-in view shows only the user-provided reference point and temporary pins. A locally loaded GeoJSON overlay is display-only and must not be treated as engineer-verified or survey-certified.
