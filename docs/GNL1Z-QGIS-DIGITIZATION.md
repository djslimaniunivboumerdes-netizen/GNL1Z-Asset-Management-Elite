# GNL1Z facility GeoJSON — local QGIS georeferencing and digitization

This is a local-only, review-first workflow for turning the attribute starter into a georeferenced GIS layer. It does **not** declare the supplied map center to be a plant datum, does not establish a surveyed boundary, and does not make OCR-derived tags or drawing geometry authoritative.

## Current starter state

`src/data/gnl1z_facility.geojson` contains 108 candidate assets with the required audit fields. Every feature intentionally has `geometry: null`: there are no inferred WGS 84 asset locations or footprints. The collection records the user-provided map view center (`35.807734, -0.266063`) only as a view reference. It is **not** a GCP coordinate and must not be copied onto equipment features.

The starter's candidate tags/locations remain preliminary. `DS-00-000-001 Rev 3` was referenced in drawing notes but was not supplied; applicable equipment-register cross-checks are pending. Four 15 m lattice light tower heights are explicitly noted on `30-810-2`; other `height_m` values are visual-only placeholders and must not be used as engineering dimensions.

## 1. Keep source material local

1. Work from controlled local copies of `30-1.pdf`, `30-810-2.pdf`, and `30-040-1.pdf`. Do not upload facility drawings to a web georeferencer, cloud GIS, or third-party conversion service.
2. Use satellite imagery from a source whose licensing and use are approved for this facility. Center the QGIS map canvas near **latitude 35.807734, longitude -0.266063** for visual orientation. A tile/image provider may receive requests for the viewed location; if that disclosure is not approved, obtain/cache approved imagery locally first.
3. Keep a record of each drawing title, revision, source file, imagery provider/acquisition date, imagery CRS, and local processing version. Revisions visible in the supplied set include `30-1` rev 7, `30-810-2` rev 7, and `30-040-1` rev 6; recheck the title blocks on the controlled copies.

## 2. Prepare the `30-1.pdf` raster for the Georeferencer

QGIS/GDAL builds that can open the PDF page as a raster may use it directly. Otherwise, render page 1 locally to a lossless image (or GeoTIFF) without cropping, rotating, stretching, or changing its aspect ratio. Example using the locally installed PyMuPDF package:

```bash
python3 - <<'PY'
import fitz

source = fitz.open("30-1.pdf")
page = source[0]
# The PDF page is rendered uniformly at 8x its 72 dpi page coordinates.
pix = page.get_pixmap(matrix=fitz.Matrix(8, 8), alpha=False)
pix.save("30-1_georef.png")
PY
```

Keep the original PDF unchanged. Record the render command and output checksum with the project notes. Do not use a screenshot or a rescaled preview if the original PDF can be rendered locally. Repeat the same controlled, uncropped, uniform render for `30-810-2.pdf` and `30-040-1.pdf` if either detail sheet is selected; each is a separate source coordinate space. The extraction script's `x/y` controls use rotated PDF page points, so if controls are picked in an 8× raster render, convert the pixel/line values consistently to page points (pixel coordinate divided by 8) and verify orientation/offset against the script output before use.

## 3. Establish defensible controls independently for each selected sheet

The five requested IDs (`810-I-901`, `810-I-902`, `810-I-903`, `LNG-LOADING-DOCK`, and `SEA-WATER-STATION`) are geometry targets, **not an assumed GCP list**. A tag or drawing outline alone does not provide a ground coordinate. Use control points only when both the source-page location and the corresponding ground coordinate are independently defensible and their identity is documented (for example, surveyed control or a formally approved geospatial reference). Do not use a visual guess or the supplied map-view center as a control.

Create a separate control set for every drawing sheet from which target paths will be selected:

| Drawing sheet | Target geometry that may be selected | Required control set |
|---|---|---|
| `30-1` | `810-I-901`, `810-I-902`, `810-I-903` | At least three non-collinear source/ground pairs on `30-1` |
| `30-810-2` | `LNG-LOADING-DOCK` | At least three non-collinear source/ground pairs on `30-810-2` |
| `30-040-1` | `SEA-WATER-STATION` | At least three non-collinear source/ground pairs on `30-040-1` |

The three tank centres or the dock/station targets may only be used as controls if their ground coordinates have themselves been independently established; they are not automatically control points merely because they are named or visible. A transform fitted to one PDF sheet must never be copied to another sheet. Prefer more than three controls and reserve independent check points where available; fitted residuals alone are not an accuracy certificate.

For each control, record its stable `control_id`, sheet, rotated-page source `x/y`, approved ground longitude/latitude, source/provenance, feature identity, operator, and date. If a selected sheet lacks three non-collinear defensible controls, do not transform targets from that sheet; leave their geometries `null` until controls are available. If a target feature cannot be identified unambiguously on its selected drawing, stop and resolve it with an authorized reviewer rather than substituting a nearby path.

## 4. Georeference and assess residuals

1. In Georeferencer settings, choose a **first-order polynomial (affine)** transform to start; use a suitable resampling method for line art (nearest neighbour or cubic) and write a new local GeoTIFF. Do not overwrite the source raster/PDF.
2. Set the target CRS from the approved control-coordinate source. If those coordinates are explicitly WGS 84 longitude/latitude, use EPSG:4326 for that step. Do not assume a local plant datum or select a projected CRS merely from the view-center coordinate.
3. Fit each selected sheet only from that sheet's reviewed control pairs. Record per-point and total RMS residuals, and compare any independent check points separately. Inspect each transformed target against its source drawing and approved reference at multiple scales. A low residual from fitted points is **not** independent validation and cannot establish survey accuracy.
4. If the transform bends/rotates the drawing implausibly or any residual is materially inconsistent, do not force a higher-order transform to make it look aligned. Recheck point identity, page orientation/rendering, image source/CRS, and drawing revision. Record unresolved residuals and leave affected geometries unlocated.
5. Require independent surveyed control/check points or an approved geospatial reference before any feature can be labelled survey-verified. None are supplied by this workflow.

## 5. Digitize assets and preserve the audit schema

1. Add the transformed raster to a local QGIS project. Use `src/data/gnl1z_facility.geojson` as the attribute/tag starting point if QGIS accepts its null-geometry features. If not, create local point, line, and polygon layers (or a GeoPackage) with the same required fields, copy only the relevant feature attributes from the starter, and combine/export the reviewed features to one mixed-geometry GeoJSON FeatureCollection.
2. For this geometry handoff, limit CAD-affine-derived geometry to the three tank IDs, `LNG-LOADING-DOCK`, and `SEA-WATER-STATION`, and only when that target's source sheet has reviewed, defensible controls and its selected paths have been manually reviewed. Leave all other candidate geometries null pending a separately approved source inventory and review. Use `30-1` for the three tanks and the corresponding detailed sheets for the dock/station; a detail P&ID/plot plan is not automatically a survey of its plant position. Do not turn OCR candidates, labels, symbols, or line-weight estimates into verified footprints.
3. For each feature retain these required properties exactly:

   - `asset_id` — candidate tag or stable group ID; do not silently repair uncertain OCR/tag text.
   - `identity_status` — keep candidate tags marked preliminary until checked against a controlled drawing and, where applicable, the equipment register.
   - `name`, `category`, `sheet_ref`, `notes` — cite the drawing identifier/revision and describe any remaining uncertainty.
   - `height_m`, `height_source` — use `height_source: "drawing_verified"` only where an explicit drawing dimension supports the value. For missing heights use a reasonable **visual-only** extrusion placeholder and `height_source: "placeholder"`; say it is not an engineering value in `notes`.
   - `location_source`, `location_status` — identify the drawing/transform and control provenance; keep the location status unverified until independent validation. Example after a reviewed fit: `location_source: "30-1.pdf rev 7; per-sheet affine transform; reviewed control file and path selections"`, `location_status: "cad_affine_derived_unverified"`.
   - `register_verification` — keep the `DS-00-000-001 Rev 3` cross-check explicitly pending until that controlled list is available and reconciled.

4. If the actual position/extent cannot be digitized reliably, leave `geometry: null`; do not create a footprint from the reference point, a guessed scale offset, or a placeholder rectangle. The 15 m value on the four typical lattice towers is the only tower-height value marked drawing-verified in this starter; recheck the source note on `30-810-2` before retaining it.
5. Save working edits to a new local output (for example `exports/gnl1z_facility.geojson`) rather than silently replacing the starter. Export GeoJSON as RFC 7946 WGS 84 longitude/latitude (EPSG:4326), with axis order **longitude, latitude**. Keep `null` geometries where unresolved and retain every property.

## 6. Validate and load in the browser

Run the local validator before handing off the export:

```bash
python3 scripts/validate_facility_geojson.py exports/gnl1z_facility.geojson
```

The validator uses Python's standard library, reads only the named local file, and makes no network requests. It checks the audit fields, enums, duplicate IDs, height values, null geometries, and WGS 84 coordinate bounds. A successful result is a schema check—not a drawing review, engineering approval, or geospatial accuracy certification.

On `/geo`, use **Load facility GeoJSON** and choose the reviewed local export. It remains in the browser session and is not uploaded or persisted by the app. Polygon features with numeric `height_m` are shown as MapLibre fill-extrusions; points and lines use matching 2D symbols. Placeholder heights render with reduced opacity and remain visibly flagged in the audit drawer. The built-in starter has no geometry, so it will show the asset directory but no invented buildings or equipment on the map until a local georeferenced layer is loaded.

## Coordinate-point matching checklist

- [ ] Imagery source, date, licensing, CRS, and local/cache status recorded.
- [ ] Each selected drawing sheet has its own at-least-three-point, non-collinear, independently defensible control set; target asset IDs are not treated as controls by default.
- [ ] Only the three named tanks, LNG Loading Dock, and Seawater Pumping Station are selected for this geometry handoff; all other candidate geometries remain null.
- [ ] No GCP was assigned the view-center coordinate by assumption.
- [ ] Transform, resampling, output CRS, control provenance, and residuals recorded; independent accuracy not claimed.
- [ ] Tags/revisions checked against controlled drawings; `DS-00-000-001 Rev 3` remains marked pending unless actually reconciled.
- [ ] Uncertain geometry remains null; placeholder heights remain labelled visual-only.
- [ ] Export passes the local validator and receives a human drawing review before use.

## Optional local PDF-vector extraction

The nine supplied plot-plan PDFs have vector paths but no extractable text layer. To inspect/export line and filled-path candidates locally, install `scripts/requirements-cad-extraction.txt` and run `scripts/extract_gnl1z_cad_vectors.py` with `--source-dir` pointing at the local PDF folder. Its default coordinates are rotated PDF page points (not CAD units, not EPSG:4326); paths include borders, hatches, symbols, dimensions and outlined text, so a reviewer must map path indices to asset footprints.

A WGS 84 output is intentionally opt-in and requires both (a) explicit, independently defensible per-sheet source/ground control pairs and (b) reviewed manual path selections. Control `control_id` values are distinct from the five target `asset_id` values; each selected sheet needs at least three non-collinear controls and its own fit. The application step is restricted to the three tank IDs, LNG Loading Dock, and Seawater Station. The supplied view-center coordinate is rejected as a GCP. See [GNL1Z-CAD-EXTRACTION.md](GNL1Z-CAD-EXTRACTION.md) for the extraction counts and why the current run retained null facility geometry.
