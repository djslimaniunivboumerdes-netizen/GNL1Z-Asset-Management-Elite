# GNL1Z Geographic Navigation

Route: `/geo` · Navigation label: **Geo Navigation**

## What the page does

- Opens at **35.807734, -0.266063**, zoom **15.21**, copied from the GeoLibre link supplied for this request. This is a user-provided map reference point, not a surveyed plant datum.
- Shows an interactive OpenStreetMap raster basemap (pan, zoom, map click) using MapLibre GL JS. Decimal latitude/longitude can be entered directly; the page does not send searches to a geocoder.
- A click or coordinate search creates a temporary pin labelled as unverified and not associated with an asset. **Share view** copies a deep link containing the current center, zoom, optional temporary pin, and 3D setting.
- Optionally loads an RFC 7946 WGS 84 GeoJSON `FeatureCollection` from a local file (10 MB / 50,000-feature limit) to render user-supplied geometries. The app requires longitude/latitude coordinate order, rejects legacy CRS declarations and out-of-range coordinates, and does not reproject. The file stays in browser memory for the session, is never uploaded or saved, and can be removed. Clicking a feature shows its local properties without matching it to the asset register.
- **3D terrain** enables regional elevation relief and map tilt. It is not a 3D model of the LNG plant, its buildings, pipe racks, roads, or equipment.
- Provides outbound links to GeoLibre and OpenStreetMap for comparison. It does not scrape, frame, or combine the rendered interfaces of unrelated map websites.

## Data sources and privacy

| Layer | Source | Limitation |
|---|---|---|
| Basemap | OpenStreetMap raster tiles (`tile.openstreetmap.org`) | General orientation; not an approved site plan or asset-location record |
| Optional terrain | AWS Open Data Terrarium elevation tiles | Regional relief only; not survey-grade and not a facility model |
| Site marker | The user-supplied GeoLibre URL | Marker placement has not been independently checked |
| Plant boundary, buildings, tagged assets | **No built-in layer** | Can be displayed only if a user selects an RFC 7946 WGS 84 GeoJSON file; its positional accuracy and engineering status are not verified by the app |

Map tiles are requested from the corresponding external providers for the visible area, so they can infer the viewport. A geocoder, browser geolocation, Supabase, or live plant-data service is not used by this page. A specific selected pin is passed to GeoLibre/OpenStreetMap only when the user chooses an external link. Local GeoJSON features and properties are never sent to the tile provider. Do not treat the basemap as a source of engineering evidence.

The map works best online. External tiles are not bulk-downloaded, cached for offline use, or redistributed. OpenStreetMap attribution is displayed in the map controls.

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
