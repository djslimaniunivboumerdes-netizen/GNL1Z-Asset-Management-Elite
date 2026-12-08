# GNL1Z facility GeoJSON — local QGIS review and digitization

This is a local, review-first workflow for checking or replacing the supplied approximate layout with geometry supported by controlled drawings and approved survey data. It does not certify a position or make OCR-derived tags authoritative.

## Current package

`src/data/gnl1z_facility.geojson` is the supplied western-GL1Z GeoJSON package with 55 features. It contains 44 polygons and 11 points; required properties are `asset_id`, `name`, `category`, `train_or_area`, `height_m`, `min_height_m`, `sheet_ref`, `color`, and `render_type`. Optional placement/tag context may use `coordinate_quality`, `location_basis`, and `tag_status`.

The supplied `GL1Z-BOUNDARY` land polygon is authoritative and must not be changed. `MAINT-WAREHOUSE-SOUTH` originally crossed it; the user approved clipping that feature only. The clipped feature is annotated with `coordinate_quality: "clipped_to_GL1Z_boundary"` and an explanatory basis. Its containment is validated, but the clip does not make its coordinates survey-grade.

The nine supplied plot-plan PDFs are in the upload workspace but were not reviewed for this integration. The current data should therefore be treated as approximate, not independently verified against those sheets. GL2Z is outside this package's scope. The marine-loading assets and LNG loading pipeway are present within the land boundary; no separately reviewed marine-extension polygon has been established. Do not expand the land boundary or invent a marine extension to make a feature fit.

## Local review workflow

1. Work from controlled local copies of the supplied PDFs and record sheet title, revision, and file checksum. Do not upload the drawings to an unapproved cloud GIS or georeferencing service.
2. Preserve the original land boundary. Review the asset footprints independently against each relevant sheet and approved survey controls. A PDF outline or a plotted coordinate is not a survey control by itself.
3. Keep each asset's existing `asset_id` and tag status. Record drawing and coordinate-quality uncertainty in `sheet_ref`, `coordinate_quality`, `location_basis`, and `tag_status` where applicable. Do not infer verification from decimal places or from the fact that a footprint is contained by the boundary.
4. For any geometry correction, retain an audit record of which feature changed, the source/revision, the method and reviewer. Do not claim survey accuracy unless independently verified against approved survey data.
5. Keep western GL1Z as the only land-area scope. Preserve marine assets as GL1Z assets; any geometry outside the supplied land boundary needs its own separately reviewed marine-extension polygon, not a modified land boundary or a GL2Z label.
6. Export RFC 7946 GeoJSON in WGS 84 longitude/latitude order. Retain all required properties and closed polygon rings.

## Validation

Run the standard-library validator after local review:

```bash
python3 scripts/validate_facility_geojson.py src/data/gnl1z_facility.geojson
```

It checks required and optional fields, unique IDs, finite WGS 84 coordinates, closed polygon rings, expected geometry/render types, exclusion of GL2Z references, and containment of all non-boundary features within the authoritative land polygon. The equivalent runtime parser runs before `/geo` renders the asset layer. A successful result verifies schema and containment only; it is not a QGIS review, drawing approval, survey certificate, or engineering sign-off.

The previous 108-feature estimated-layout workflow is not compatible with this supplied 55-feature schema. Do not use an older generator to replace the supplied package accidentally.
