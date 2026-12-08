# GNL1Z local CAD-vector extraction

## Current source package and review status

`src/data/gnl1z_facility.geojson` is the supplied 55-feature package (44 polygons and 11 points), not output from the historical estimated-layout generator. It contains the supplied western GL1Z land boundary, 39 extrusion assets, 4 pipe-rack footprints, and 11 point assets. All feature positions are approximate and are not survey-grade.

The nine plot-plan PDFs were supplied in the upload workspace (`30-040-1.pdf`, `30-050-1.pdf`, `30-060-1.pdf`, `30-1.pdf`, `30-700-1.pdf`, `30-7X0-1.pdf`, `30-810-2.pdf`, `30-820-1.pdf`, and `85-X00-1.pdf`). They have **not** been reviewed or digitized as part of this map integration. Do not describe the current GeoJSON as independently verified against those PDFs.

The user approved clipping `MAINT-WAREHOUSE-SOUTH` to the supplied land boundary. Its feature has `coordinate_quality: "clipped_to_GL1Z_boundary"` and an explanatory `location_basis`; the boundary itself is unchanged. Containment is now checked by the offline validator, but the clip is not a survey verification.

## Local vector extraction

The extractor is local-only and makes no network requests. When reviewing controlled copies, install the optional dependencies and point it at the local PDF directory:

```bash
python3 -m pip install -r scripts/requirements-cad-extraction.txt
python3 scripts/extract_gnl1z_cad_vectors.py \
  --source-dir /path/to/local/gnl1z-pdfs \
  --local-vector-output /tmp/gnl1z-cad-vectors.jsonl.gz
```

The JSONL output is in displayed PDF page points—not CAD model units, not GeoJSON, and not WGS 84. Paths may include borders, hatches, symbols, dimensions, and outlined text; extraction counts do not identify an asset. Review source path indices against each controlled sheet before digitizing.

Any transformation to WGS 84 must be based on independently defensible, sheet-specific control pairs and reviewed feature selections. Never use the map's display center as a GCP. Do not copy a transform between sheets. Record source drawing/revision, controls, fitted residuals, independent check points, and reviewer. A small fitted residual is not an accuracy certificate; no geometry should be labelled survey-verified without an approved independent survey check.

## Dataset checks

Run the current standard-library validator:

```bash
python3 scripts/validate_facility_geojson.py src/data/gnl1z_facility.geojson
```

It validates the required 3D schema, optional coordinate-quality fields, unique IDs, WGS 84 coordinate ranges, polygon ring closure, render-type compatibility, western-GL1Z scope (excluding GL2Z), and containment of non-boundary features within the authoritative `GL1Z-BOUNDARY`. It confirms data consistency and scope only—not drawing correctness, positional accuracy, engineering dimensions, or legal boundary status.

The current `/geo` CAD grid is generated locally in the map component; it does not load a separate overlay file or infer asset geometry from the grid. Do not run an older estimated-layout workflow against the supplied 55-feature package.
