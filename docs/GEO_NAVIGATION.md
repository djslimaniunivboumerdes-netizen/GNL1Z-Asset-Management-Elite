# GNL1Z Geographic Navigation

Route: `/geo` · Navigation label: **Geo Navigation**

## Current map workspace

- `/geo` is a clean, full-screen `100dvh` MapLibre workspace with no app sidebar/header or stacked disclaimer cards. MapLibre CSS is bundled locally.
- The default basemap is a local **CAD Grid · Offline** style. It requires no API key, remote tiles, or geocoder. **Satellite** (Esri World Imagery) and **OSM** are optional online basemaps and are loaded only after selection.
- The bundled `src/data/gnl1z_facility.geojson` contains 55 features: 44 polygons and 11 points. It has 39 extrusion footprints, 4 pipe-rack footprints, 11 point assets, and the supplied `GL1Z-BOUNDARY` polygon. The map renders 3D extrusions, labels, boundary, navigation/scale controls, asset search, measurement, local walkdown pins, and punch-list CSV/GeoJSON export.
- Search and direct links use the local asset IDs and feature geometry; sharing falls back to a selectable copy prompt when clipboard permissions are unavailable. Walkdown pins are stored in this browser's local storage and are not uploaded.
- The scope is **western GL1Z**. GL2Z references are rejected by the package validator. The map constrains navigation and pins/measurements to the supplied land polygon; it does not change that polygon.

## Dataset validation and approved geometry edit

The supplied land boundary is authoritative. `MAINT-WAREHOUSE-SOUTH` originally crossed it, so that feature was clipped to the land boundary as explicitly approved; the boundary itself was left unchanged. The clipped feature is marked with `coordinate_quality: "clipped_to_GL1Z_boundary"` and an explanatory `location_basis` property. A geometry containment audit and the runtime validator both confirm that all 54 non-boundary features—including the clipped warehouse—are contained by the supplied polygon.

Run the standard-library validator with:

```bash
python3 scripts/validate_facility_geojson.py src/data/gnl1z_facility.geojson
```

It checks the required asset properties (`asset_id`, `name`, `category`, `train_or_area`, `height_m`, `min_height_m`, `sheet_ref`, `color`, and `render_type`), optional quality fields, unique IDs, valid WGS 84 coordinate ranges, closed polygon rings, render/geometry compatibility, containment within `GL1Z-BOUNDARY`, and exclusion of GL2Z references. `src/lib/facilityGeoJson.ts` applies equivalent checks before the map consumes the package.

This validation confirms schema and geometric containment, **not** survey accuracy, as-built location, engineering dimensions, or legal boundary status. The supplied geometry remains approximate. In particular, clipping an asset to a boundary is a scope correction, not a survey verification. The nine uploaded plot-plan PDFs were not reviewed as part of this integration.

## Marine scope note

The supplied package includes marine-loading assets and an LNG loading pipeway; their current geometries lie inside the supplied land polygon. No separately reviewed marine-extension polygon was provided or established here. The land boundary has not been expanded, and no asset has been relabelled GL2Z. A future extension requires a separately reviewed geometry before it can be represented outside the land boundary.

## Data sources and privacy

| Layer | Source | Limitation |
|---|---|---|
| Default CAD grid | Generated in the local map component | Orientation aid only; not a survey grid or asset-position evidence |
| Facility geometry | Supplied `src/data/gnl1z_facility.geojson` package | Approximate; no survey-grade accuracy is claimed. The warehouse feature has an explicitly marked boundary clip |
| Optional Satellite | Esri World Imagery tile service | Online-only; provider terms/availability apply; viewport is disclosed to the provider |
| Optional OSM | OpenStreetMap raster tiles | Online-only; attribution and tile-use policy apply; viewport is disclosed to the provider |
| Walkdown pins | Browser `localStorage` | Local to this browser/device; export explicitly as CSV or GeoJSON to share |

The initial CAD style contains no external basemap source. The only external map-tile requests are made if the user selects Satellite or OSM. The page does not use a geocoder or browser geolocation. Search and measurements are handled locally. Facility geometry, search text, and walkdown pins are not sent to tile providers; only the viewport is disclosed when an online basemap is selected.

## Precision and engineering boundary

Coordinates use WGS 84 longitude/latitude and are suitable for visual layout only. Decimal precision is coordinate resolution, **not positional accuracy**. Optional `coordinate_quality`, `location_basis`, and `tag_status` properties describe the supplied evidence where provided; absence of those properties must not be interpreted as verification. The map's disclaimer says coordinates are approximate and not survey-grade, and a selected feature can expose its quality/basis/status properties.

Do not use this map for field navigation, work permits, isolation, lifting, emergency response, operations, or engineering design. Map zoom, online imagery, and 3D tilt do not improve geometry accuracy or provenance.
