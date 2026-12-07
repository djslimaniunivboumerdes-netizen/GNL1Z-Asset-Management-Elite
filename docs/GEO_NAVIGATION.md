# GNL1Z Geographic Navigation

Route: `/geo` · Navigation label: **Geo Navigation**

## What the page does

- Opens at **35.807734, -0.266063**, zoom **15.21**, copied from the GeoLibre link supplied for this request. This is a user-provided map reference point, not a surveyed plant datum.
- Shows a map-first MapLibre view with six selectable basemap layouts: street, light, dark, Voyager, satellite imagery, and topographic. Pan/zoom and map-click pinning work directly on the map; mobile panning uses a single finger.
- The always-visible search checks GNL1Z place names, asset tags, drawing references, and typed coordinates locally; it does not call a geocoder. A place only moves the map when its GeoJSON has valid geometry. Null-geometry records remain searchable and open their details without a fabricated map position.
- A map click or coordinate search creates a temporary pin labelled as unverified and not associated with an asset. **Copy map link** copies the current center, zoom, optional temporary pin, and 3D setting; the current basemap choice is not encoded in the link.
- Optionally loads an RFC 7946 WGS 84 GeoJSON `FeatureCollection` from a local file (10 MB / 50,000-feature limit) to render user-supplied geometries. The app requires longitude/latitude coordinate order, rejects legacy CRS declarations and out-of-range coordinates, does not reproject, and additionally rejects duplicate IDs in a facility-asset GeoJSON. The file stays in browser memory for the session, is never uploaded or saved, and can be removed. Clicking a feature shows its local properties without matching it to the asset register.
- Shows the bundled 108-row candidate facility directory offline and overlays Supabase `facility_assets` rows by stable asset ID when the authenticated client is configured. Audit status/summary and append-only inspection notes use RLS-protected writes; local-file audit edits remain session-only. Height-source filtering and GeoJSON upload/download tools are tucked into the map layers panel rather than shown as default cards.
- The layers panel also provides optional regional 3D terrain. A separate procedural Three.js layer can render schematic LNG tank, storage flare, and lattice-tower models only when their asset features contain valid WGS 84 geometry. Its footprint scale is illustrative; placeholder heights stay flagged. No model is placed at the map-view center.

## Data sources and privacy

| Layer | Source | Limitation |
|---|---|---|
| Basemap layouts | OpenStreetMap, CARTO Light/Dark/Voyager, Esri World Imagery, and OpenTopoMap raster tiles | General orientation; provider availability and terms vary. Not an approved site plan or asset-location record |
| Optional terrain | AWS Open Data Terrarium elevation tiles | Regional relief only; not survey-grade and not a facility model |
| Site marker | The user-supplied GeoLibre URL | Marker placement has not been independently checked |
| Facility asset directory | Bundled candidate GeoJSON; optional `facility_assets` Supabase rows when configured | The current 108-feature starter has null geometry. A local RFC 7946 WGS 84 facility GeoJSON can still be loaded as an offline/session fallback; imported/server geometry is not automatically survey-certified |
| Audit status and inspection notes | Supabase `facility_assets` / `facility_inspection_notes` when configured | Authenticated writes are RLS/column-grant restricted; otherwise edits remain session-only |

Map tiles are requested from the selected external provider for the visible area, so that provider can infer the viewport. The page does not use a geocoder or browser geolocation. Search queries are matched against the bundled/loaded GNL1Z facility records in the browser. When Supabase is configured, `/geo` reads facility metadata and writes audit fields/inspection notes through the authenticated client; the bundled data and local GeoJSON upload continue to work if Supabase is not configured or is unavailable. Facility GeoJSON, search text, and asset properties are not sent to map-tile providers. Do not treat the basemap as a source of engineering evidence.

The basemaps work best online. External tiles are not bulk-downloaded, cached for offline use, or redistributed. The local facility starter/upload remains available offline, but server-backed edits require Supabase access. Provider attribution is displayed in the map controls.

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
