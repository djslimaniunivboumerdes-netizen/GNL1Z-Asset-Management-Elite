# GNL1Z local CAD-vector extraction results

## Inputs and extraction

The supplied local set contains nine single-page, vector-only PDF plots: `30-1.pdf`, `30-040-1.pdf`, `30-050-1.pdf`, `30-060-1.pdf`, `30-700-1.pdf`, `30-7X0-1.pdf`, `30-810-2.pdf`, `30-820-1.pdf`, and `85-X00-1.pdf`. PyMuPDF found no extractable text on these pages; most plotted labels are paths. The extractor therefore does not claim OCR/tag recognition. It exports qualifying filled and stroked vector paths as Shapely geometries, including curves sampled at fixed intervals, and applies PDF page rotation to use a top-left-origin displayed-page frame.

Run the reproducible extractor locally (the PDF set is not copied into this repository):

```bash
python3 -m pip install -r scripts/requirements-cad-extraction.txt
python3 scripts/extract_gnl1z_cad_vectors.py \
  --source-dir /path/to/local/gnl1z-pdfs \
  --local-vector-output /tmp/gnl1z-cad-vectors.jsonl.gz
```

The extraction performed for this change found **132,081 raw vector paths** and retained **5,394 filtered polygon/line path records** for review. The gzip JSONL generated during the run was a temporary local artifact and is not committed; the script can reproduce it from the nine source PDFs.

| Sheet | Raw paths | Filled polygon records | Stroked line records |
|---|---:|---:|---:|
| 30-1 | 13,286 | 146 | 151 |
| 30-040-1 | 7,565 | 178 | 144 |
| 30-050-1 | 6,290 | 518 | 95 |
| 30-060-1 | 20,276 | 147 | 473 |
| 30-700-1 | 6,641 | 616 | 165 |
| 30-7X0-1 | 7,585 | 363 | 110 |
| 30-810-2 | 15,483 | 579 | 154 |
| 30-820-1 | 6,775 | 665 | 73 |
| 85-X00-1 | 48,180 | 310 | 507 |

The counts are vector candidates after size filtering, not semantic asset outlines. They include drawing borders, dimensions, hatches, symbols and outlined labels; the script requires a reviewer to specify path indices for each asset rather than guessing a tank/dock/station footprint from line density.

## Georeferencing result: withheld

No WGS 84 asset geometry was written to `src/data/gnl1z_facility.geojson`; its unresolved feature geometries remain `null`. The five requested asset IDs are geometry targets, not a ready-made set of ground-control points. A 2D affine fit needs at least three non-collinear, independently defensible source/ground control pairs on each selected sheet. The detailed `30-040-1` and `30-810-2` pages have their own page coordinates, so a `30-1` transform cannot be copied to them; each selected sheet needs its own controls and fit.

The supplied `35.807734, -0.266063` pair remains only a map-view reference and was deliberately rejected as a control point by the script. The drawings' north arrows and printed plant grids do not, by themselves, establish an EPSG:4326 transformation. No geometry is tagged `geometry_source: "cad_affine_derived"` until the source/ground controls and manual asset path selections are supplied and reviewed.

The extractor supports an explicit `--anchors` control file, manual `--selections` of path indices, and `--apply-geojson` output. The control file uses stable `control_id` values (not the five target asset IDs), with at least three non-collinear controls on every selected source sheet. Manual geometry application is restricted to `810-I-901`, `810-I-902`, `810-I-903`, `LNG-LOADING-DOCK`, and `SEA-WATER-STATION`; the supplied view-center pair is rejected. The tool records per-sheet RMS/max residuals and `geometry_source: "cad_affine_derived"` only for manually selected shapes. Its JSONL extraction output is in rotated PDF page points—not CAD model units and not GeoJSON/WGS 84—so it must not be loaded directly into the map.

## Confirmed source limits

- The controlled equipment list `DS-00-000-001 Rev 3` and the cited `DS-000-A-001` equipment list were not supplied in the local PDFs or found by the simple Drive filename searches. Equipment-register verification remains pending.
- The three LNG tank identities are visible as plan candidates on `30-1`, and the supplied 30-040/30-810 sheets are useful for station/dock drawing detail, but no surveyed or independently validated WGS 84 coordinates were present in the local extraction.
- The existing 15 m height note for the four typical lattice light towers remains the only drawing-verified height value in the starter. Tank/flare heights, footprints, capacities and service descriptions remain placeholders/null pending controlled sources.
- Sheet revisions currently recorded in the starter remain `30-1 Rev 7`, `30-040-1 Rev 6`, and `30-810-2 Rev 7`; other cited sheet revisions remain unconfirmed.
