#!/usr/bin/env python3
"""Extract vector paths from local GNL1Z plot-plan PDFs.

The default output is drawing-local only: coordinates are rotated PDF page
points (origin at top-left), not CAD model units and not EPSG:4326. A WGS 84
facility export is only written when both an explicit per-sheet GCP file and a
manual path-selection file are supplied. The map-view reference coordinate is
never treated as a GCP.

Install optional dependencies with:
    python3 -m pip install -r scripts/requirements-cad-extraction.txt

Example, local extraction only:
    python3 scripts/extract_gnl1z_cad_vectors.py \
      --source-dir /path/to/local/pdfs \
      --local-vector-output /tmp/gnl1z-vectors.jsonl.gz

The --anchors format is {"control_points": [{"control_id", "sheet", "x",
"y", "longitude", "latitude"}, ...]}. The --selections format is
{"assets": [{"asset_id", "sheet", "page": 1, "path_indices": [12, 34]}, ...]}.
Control x/y are points in the extractor's rotated PDF-page-point coordinates.
At least three non-collinear, independently defensible controls are required on
each selected sheet. Control IDs are not asset IDs: the five requested assets
are geometry targets, not a required set of ground-control pairs. Each detailed
sheet needs its own controls; a 30-1 transform is never copied to another page.
Selections are manual CAD path indices; this script does not guess which of the
many hatches, symbols, dimensions, borders, or outlined text are an asset. Only
the three LNG tank IDs from 30-1, LNG-LOADING-DOCK from 30-810-2, and
SEA-WATER-STATION from 30-040-1 may be written by the optional WGS 84 step.
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

try:
    import numpy as np
    import pymupdf
    from shapely.geometry import LineString, MultiLineString, MultiPolygon, Polygon, mapping
    from shapely.ops import polygonize, transform as transform_geometry, unary_union
except ImportError as exc:  # pragma: no cover - message is the intended behavior
    raise SystemExit(
        "Missing CAD extraction dependency. Install with: "
        "python3 -m pip install -r scripts/requirements-cad-extraction.txt"
    ) from exc

EXPECTED_PDFS = (
    "30-1.pdf",
    "30-040-1.pdf",
    "30-050-1.pdf",
    "30-060-1.pdf",
    "30-700-1.pdf",
    "30-7X0-1.pdf",
    "30-810-2.pdf",
    "30-820-1.pdf",
    "85-X00-1.pdf",
)
TARGET_SHEETS = {
    "810-I-901": "30-1",
    "810-I-902": "30-1",
    "810-I-903": "30-1",
    "LNG-LOADING-DOCK": "30-810-2",
    "SEA-WATER-STATION": "30-040-1",
}
GEOMETRY_TARGET_IDS = set(TARGET_SHEETS)
REFERENCE_VIEW = (-0.266063, 35.807734)  # longitude, latitude; context only
CURVE_STEPS = 12


def point_xy(point: Any, page: Any) -> tuple[float, float]:
    """Convert a PyMuPDF point to the displayed, rotated page coordinate frame."""
    source = pymupdf.Point(float(point[0]), float(point[1]))
    transformed = source * page.rotation_matrix
    return float(transformed.x), float(transformed.y)


def cubic_bezier(p0: tuple[float, float], p1: tuple[float, float],
                 p2: tuple[float, float], p3: tuple[float, float],
                 steps: int = CURVE_STEPS) -> list[tuple[float, float]]:
    points: list[tuple[float, float]] = []
    for i in range(1, steps + 1):
        t = i / steps
        u = 1.0 - t
        x = u**3 * p0[0] + 3 * u**2 * t * p1[0] + 3 * u * t**2 * p2[0] + t**3 * p3[0]
        y = u**3 * p0[1] + 3 * u**2 * t * p1[1] + 3 * u * t**2 * p2[1] + t**3 * p3[1]
        points.append((x, y))
    return points


def rect_polygon(rect: Any, page: Any) -> Polygon:
    corners = [
        (rect.x0, rect.y0), (rect.x1, rect.y0),
        (rect.x1, rect.y1), (rect.x0, rect.y1),
    ]
    return Polygon([point_xy(point, page) for point in corners])


def quad_polygon(quad: Any, page: Any) -> Polygon:
    corners = [quad.ul, quad.ur, quad.lr, quad.ll]
    return Polygon([point_xy(point, page) for point in corners])


def close_enough(a: tuple[float, float], b: tuple[float, float]) -> bool:
    return math.isclose(a[0], b[0], abs_tol=1e-4) and math.isclose(a[1], b[1], abs_tol=1e-4)


def make_path_geometries(drawing: dict[str, Any], page: Any,
                         minimum_area: float, minimum_length: float) -> list[tuple[str, Any]]:
    """Turn a PDF drawing path into filtered Shapely polygons/lines."""
    has_fill = drawing.get("fill") is not None
    has_stroke = drawing.get("color") is not None
    if not has_fill and not has_stroke:
        return []

    subpaths: list[list[tuple[float, float]]] = []
    explicit_polygons: list[Polygon] = []
    explicit_lines: list[LineString] = []
    current: list[tuple[float, float]] = []

    def finish_subpath() -> None:
        nonlocal current
        if len(current) >= 2:
            subpaths.append(current)
        current = []

    def start_at(point: tuple[float, float]) -> None:
        nonlocal current
        if not current:
            current = [point]
        elif not close_enough(current[-1], point):
            finish_subpath()
            current = [point]

    for item in drawing.get("items", []):
        command = item[0]
        if command == "l":
            start, end = point_xy(item[1], page), point_xy(item[2], page)
            start_at(start)
            if not current or not close_enough(current[-1], end):
                current.append(end)
        elif command == "c":
            p0, p1, p2, p3 = (point_xy(point, page) for point in item[1:5])
            start_at(p0)
            current.extend(cubic_bezier(p0, p1, p2, p3))
        elif command == "re":
            finish_subpath()
            rectangle = rect_polygon(item[1], page)
            if not rectangle.is_empty:
                explicit_polygons.append(rectangle)
                explicit_lines.append(LineString(rectangle.exterior.coords))
        elif command == "qu":
            finish_subpath()
            quadrilateral = quad_polygon(item[1], page)
            if not quadrilateral.is_empty:
                explicit_polygons.append(quadrilateral)
                explicit_lines.append(LineString(quadrilateral.exterior.coords))
        else:
            # Unknown PDF operators are deliberately skipped rather than guessed.
            finish_subpath()
    finish_subpath()

    polygons: list[Polygon] = list(explicit_polygons)
    lines: list[LineString] = list(explicit_lines) if has_stroke else []
    close_path = bool(drawing.get("closePath"))
    for coordinates in subpaths:
        if len(coordinates) < 2:
            continue
        distinct = len({(round(x, 5), round(y, 5)) for x, y in coordinates})
        if has_fill and distinct >= 3:
            ring = list(coordinates)
            if not close_enough(ring[0], ring[-1]):
                ring.append(ring[0])  # PDF fills implicitly close subpaths.
            try:
                polygon: Any = Polygon(ring)
                if not polygon.is_valid:
                    polygon = polygon.buffer(0)
                if not polygon.is_empty:
                    candidates = list(polygon.geoms) if polygon.geom_type == "MultiPolygon" else [polygon]
                    polygons.extend(candidate for candidate in candidates if candidate.geom_type == "Polygon")
            except (ValueError, TypeError):
                pass
        if has_stroke:
            line_coords = list(coordinates)
            if close_path and not close_enough(line_coords[0], line_coords[-1]):
                line_coords.append(line_coords[0])
            try:
                line = LineString(line_coords)
                if line.is_valid and not line.is_empty:
                    lines.append(line)
            except (ValueError, TypeError):
                pass

    results: list[tuple[str, Any]] = []
    # Keep glyph/hatch noise out of the review output, but retain plot-plan-scale
    # linework. These are vector candidates, never pre-labelled asset footprints.
    polygons = [polygon for polygon in polygons if polygon.area >= minimum_area]
    lines = [line for line in lines if line.length >= minimum_length]
    if polygons:
        merged_polygons = unary_union(polygons)
        results.append(("polygon", merged_polygons))
    if lines:
        results.append(("line", lines[0] if len(lines) == 1 else MultiLineString(lines)))
    return results


def load_json(path: Path, key: str) -> list[dict[str, Any]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    items = payload.get(key) if isinstance(payload, dict) else None
    if not isinstance(items, list):
        raise ValueError(f"{path} must contain a '{key}' array.")
    return items


def fit_affine_by_sheet(controls_path: Path) -> dict[str, dict[str, Any]]:
    controls = load_json(controls_path, "control_points")
    by_sheet: dict[str, list[dict[str, Any]]] = defaultdict(list)
    control_ids_by_sheet: dict[str, set[str]] = defaultdict(set)
    for control in controls:
        required = ("control_id", "sheet", "x", "y", "longitude", "latitude")
        if not all(key in control for key in required):
            raise ValueError(f"Each control point must include {', '.join(required)}.")
        control_id = str(control["control_id"]).strip()
        sheet = str(control["sheet"]).strip()
        if not control_id:
            raise ValueError("Each control point must have a non-empty control_id.")
        if sheet not in {Path(name).stem for name in EXPECTED_PDFS}:
            raise ValueError(f"Control {control_id} names an unexpected drawing sheet: {sheet}.")
        if control_id in control_ids_by_sheet[sheet]:
            raise ValueError(f"Duplicate control_id {control_id!r} on sheet {sheet}.")
        control_ids_by_sheet[sheet].add(control_id)
        try:
            x, y = float(control["x"]), float(control["y"])
            lon, lat = float(control["longitude"]), float(control["latitude"])
        except (TypeError, ValueError) as exc:
            raise ValueError(f"Control {control_id} coordinates must be numeric.") from exc
        if not all(math.isfinite(value) for value in (x, y, lon, lat)):
            raise ValueError(f"Control {control_id} coordinates must be finite.")
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            raise ValueError(f"Control {control_id} is outside WGS 84 bounds.")
        if math.isclose(lon, REFERENCE_VIEW[0], abs_tol=1e-9) and math.isclose(lat, REFERENCE_VIEW[1], abs_tol=1e-9):
            raise ValueError(
                "The supplied map-view center is context only and cannot be used as a GCP. "
                "Provide independently verified control coordinates instead."
            )
        by_sheet[sheet].append({
            "control_id": control_id, "x": x, "y": y,
            "longitude": lon, "latitude": lat,
        })

    transforms: dict[str, dict[str, Any]] = {}
    for sheet, sheet_controls in by_sheet.items():
        if len(sheet_controls) < 3:
            raise ValueError(f"Sheet {sheet} needs at least three non-collinear GCPs; got {len(sheet_controls)}.")
        design = np.array([[c["x"], c["y"], 1.0] for c in sheet_controls], dtype=float)
        if np.linalg.matrix_rank(design) < 3:
            raise ValueError(f"GCPs for {sheet} are collinear or duplicated; affine transform is undefined.")
        lon_values = np.array([c["longitude"] for c in sheet_controls], dtype=float)
        lat_values = np.array([c["latitude"] for c in sheet_controls], dtype=float)
        lon_coef, _, _, _ = np.linalg.lstsq(design, lon_values, rcond=None)
        lat_coef, _, _, _ = np.linalg.lstsq(design, lat_values, rcond=None)
        predicted_lon = design @ lon_coef
        predicted_lat = design @ lat_coef
        mean_lat = float(np.mean(lat_values))
        errors_m = np.hypot(
            (predicted_lon - lon_values) * 111_320.0 * math.cos(math.radians(mean_lat)),
            (predicted_lat - lat_values) * 111_320.0,
        )
        transforms[sheet] = {
            "lon_coef": lon_coef.tolist(), "lat_coef": lat_coef.tolist(),
            "controls": sheet_controls, "rms_error_m": float(np.sqrt(np.mean(errors_m**2))),
            "max_error_m": float(np.max(errors_m)),
        }
    return transforms


def affine_geometry(geometry: Any, transform: dict[str, Any]) -> Any:
    lon_coef = np.asarray(transform["lon_coef"], dtype=float)
    lat_coef = np.asarray(transform["lat_coef"], dtype=float)

    def project(x: Any, y: Any, z: Any = None) -> Any:
        x_array, y_array = np.asarray(x), np.asarray(y)
        longitude = lon_coef[0] * x_array + lon_coef[1] * y_array + lon_coef[2]
        latitude = lat_coef[0] * x_array + lat_coef[1] * y_array + lat_coef[2]
        if z is None:
            return longitude, latitude
        return longitude, latitude, z

    return transform_geometry(project, geometry)


def validate_wgs84_polygon(geometry: Any, asset_id: str) -> None:
    if geometry.is_empty or not geometry.is_valid or geometry.geom_type not in {"Polygon", "MultiPolygon"}:
        raise ValueError(f"Affine result for {asset_id} is not a valid non-empty polygon.")
    west, south, east, north = geometry.bounds
    if not all(math.isfinite(value) for value in (west, south, east, north)):
        raise ValueError(f"Affine result for {asset_id} contains non-finite coordinates.")
    if west < -180 or east > 180 or south < -90 or north > 90:
        raise ValueError(f"Affine result for {asset_id} falls outside WGS 84 bounds; no geometry was written.")


def selected_local_geometry(records_by_path: dict[tuple[str, int, int], list[tuple[str, int, Any]]],
                            selection: dict[str, Any]) -> Any:
    sheet = str(selection["sheet"])
    page = int(selection.get("page", 1))
    selected = set(int(index) for index in selection.get("path_indices", []))
    if not selected:
        raise ValueError(f"Selection for {selection.get('asset_id')} has no path_indices.")
    parts = [
        geometry
        for path_index in selected
        for kind, _, geometry in records_by_path.get((sheet, page, path_index), [])
        if kind in {"polygon", "line"}
    ]
    if not parts:
        raise ValueError(f"No extracted vector paths matched selection for {selection.get('asset_id')} on {sheet}.")
    merged = unary_union(parts)

    def collect_polygons(geometry: Any) -> list[Polygon]:
        if geometry.geom_type == "Polygon":
            return [geometry]
        if geometry.geom_type == "MultiPolygon" or geometry.geom_type == "GeometryCollection":
            return [polygon for part in geometry.geoms for polygon in collect_polygons(part)]
        return []

    polygon_parts = collect_polygons(merged)
    if not polygon_parts:
        def collect_lines(geometry: Any) -> list[LineString]:
            if geometry.geom_type == "LineString":
                return [geometry]
            if geometry.geom_type in {"MultiLineString", "GeometryCollection"}:
                return [line for part in geometry.geoms for line in collect_lines(part)]
            return []

        line_parts = collect_lines(merged)
        polygon_parts = list(polygonize(unary_union(line_parts))) if line_parts else []
    if not polygon_parts:
        raise ValueError(f"Selected paths for {selection.get('asset_id')} do not form a closed polygon.")
    return polygon_parts[0] if len(polygon_parts) == 1 else MultiPolygon(polygon_parts)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, required=True, help="Directory containing the nine local PDFs.")
    parser.add_argument("--local-vector-output", type=Path, help="Optional gzip JSONL of filtered vector paths in PDF page points.")
    parser.add_argument("--minimum-area-pt2", type=float, default=3.0, help="Minimum filled-path polygon area to keep (PDF point²).")
    parser.add_argument("--minimum-line-length-pt", type=float, default=10.0, help="Minimum stroked path length to keep (PDF points).")
    parser.add_argument("--anchors", type=Path, help="Optional per-sheet GCP JSON; see module docstring.")
    parser.add_argument("--selections", type=Path, help="Optional manual asset path-index JSON; see module docstring.")
    parser.add_argument("--apply-geojson", type=Path, help="Apply selected affine-derived geometry to a facility GeoJSON, only with --anchors and --selections.")
    args = parser.parse_args()

    if bool(args.anchors) != bool(args.selections) or bool(args.apply_geojson) != bool(args.anchors):
        parser.error("--anchors, --selections, and --apply-geojson must be supplied together; omit all three for extraction-only.")

    pdf_paths = [args.source_dir / name for name in EXPECTED_PDFS]
    missing_pdfs = [str(path) for path in pdf_paths if not path.is_file()]
    if missing_pdfs:
        parser.error("Missing expected local PDF(s): " + ", ".join(missing_pdfs))

    affine = fit_affine_by_sheet(args.anchors) if args.anchors else {}
    selections = load_json(args.selections, "assets") if args.selections else []
    if args.anchors and not selections:
        parser.error("--selections must include at least one reviewed target asset.")
    if any(not isinstance(selection, dict) for selection in selections):
        raise ValueError("Every asset selection must be a JSON object.")
    for selection in selections:
        if not isinstance(selection.get("asset_id"), str) or not selection["asset_id"].strip():
            raise ValueError("Each asset selection must include a non-empty asset_id.")
        if not isinstance(selection.get("sheet"), str) or not selection["sheet"].strip():
            raise ValueError(f"Selection for {selection['asset_id']} must include a drawing sheet.")
        indices = selection.get("path_indices")
        if not isinstance(indices, list) or not indices or any(type(index) is not int or index < 0 for index in indices):
            raise ValueError(f"Selection for {selection['asset_id']} needs non-negative integer path_indices.")
        page = selection.get("page", 1)
        if type(page) is not int or page < 1:
            raise ValueError(f"Selection for {selection['asset_id']} must use a positive page number.")
    selection_ids = [str(selection.get("asset_id", "")).strip() for selection in selections]
    duplicate_ids = sorted({asset_id for asset_id in selection_ids if selection_ids.count(asset_id) > 1})
    if duplicate_ids:
        raise ValueError("Each target asset may be selected only once: " + ", ".join(duplicate_ids))
    disallowed_ids = set(selection_ids) - GEOMETRY_TARGET_IDS
    if disallowed_ids:
        raise ValueError(
            "Affine geometry application is limited to the three LNG tanks, LNG-LOADING-DOCK, "
            "and SEA-WATER-STATION; disallowed: " + ", ".join(sorted(disallowed_ids))
        )
    for selection in selections:
        asset_id = str(selection["asset_id"]).strip()
        expected_sheet = TARGET_SHEETS[asset_id]
        if selection["sheet"] != expected_sheet:
            raise ValueError(f"{asset_id} must be selected from {expected_sheet}; received {selection['sheet']}.")
    if selections:
        missing_selection_sheets = sorted({str(selection.get("sheet", "")) for selection in selections} - set(affine))
        if missing_selection_sheets:
            raise ValueError("No affine controls supplied for selected sheet(s): " + ", ".join(missing_selection_sheets))
        unknown_ids = set(selection_ids) - {
            str(feature.get("properties", {}).get("asset_id"))
            for feature in json.loads(args.apply_geojson.read_text(encoding="utf-8")).get("features", [])
        }
        if unknown_ids:
            raise ValueError("Selected asset IDs are absent from the facility GeoJSON: " + ", ".join(sorted(unknown_ids)))

    stats: dict[str, Counter[str]] = defaultdict(Counter)
    total_raw_paths = 0
    output_handle = None
    if args.local_vector_output:
        args.local_vector_output.parent.mkdir(parents=True, exist_ok=True)
        output_handle = gzip.open(args.local_vector_output, "wt", encoding="utf-8", compresslevel=6, newline="\n")

    # Keep only explicitly selected path geometries in memory for the optional
    # feature-output step; the complete drawing inventory streams to disk.
    wanted_paths: dict[str, set[int]] = defaultdict(set)
    for selection in selections:
        wanted_paths[str(selection["sheet"])].update(int(i) for i in selection.get("path_indices", []))
    selected_records: dict[tuple[str, int, int], list[tuple[str, int, Any]]] = defaultdict(list)

    try:
        for pdf_path in pdf_paths:
            sheet = pdf_path.stem
            document = pymupdf.open(pdf_path)
            for page_number, page in enumerate(document, start=1):
                sheet_stats = stats[sheet]
                sheet_stats["pages"] += 1
                page_width, page_height = float(page.rect.width), float(page.rect.height)
                drawings = page.get_drawings()
                sheet_stats["raw_paths"] += len(drawings)
                total_raw_paths += len(drawings)
                for path_index, drawing in enumerate(drawings):
                    extracted = make_path_geometries(
                        drawing, page, args.minimum_area_pt2, args.minimum_line_length_pt,
                    )
                    for kind, geometry in extracted:
                        sheet_stats[f"{kind}_records"] += 1
                        sheet_stats["extracted_records"] += 1
                        if path_index in wanted_paths.get(sheet, set()):
                            selected_records[(sheet, page_number, path_index)].append((kind, path_index, geometry))
                        if output_handle:
                            record = {
                                "type": "cad_vector_path",
                                "sheet": sheet,
                                "page": page_number,
                                "path_index": path_index,
                                "kind": kind,
                                "coordinate_space": "rotated_pdf_page_points_top_left_origin",
                                "page_width": page_width,
                                "page_height": page_height,
                                "geometry": mapping(geometry),
                            }
                            output_handle.write(json.dumps(record, separators=(",", ":"), allow_nan=False) + "\n")
            document.close()
    finally:
        if output_handle:
            output_handle.close()

    if selections:
        payload = json.loads(args.apply_geojson.read_text(encoding="utf-8"))
        feature_by_asset = {
            feature.get("properties", {}).get("asset_id"): feature
            for feature in payload.get("features", [])
            if isinstance(feature, dict)
        }
        for selection in selections:
            asset_id, sheet = str(selection["asset_id"]), str(selection["sheet"])
            page_number = int(selection.get("page", 1))
            selected = selected_local_geometry(selected_records, selection)
            derived = affine_geometry(selected, affine[sheet])
            validate_wgs84_polygon(derived, asset_id)
            feature = feature_by_asset[asset_id]
            feature["geometry"] = mapping(derived)
            properties = feature.setdefault("properties", {})
            properties["geometry_source"] = "cad_affine_derived"
            properties["location_source"] = f"{sheet}.pdf local vector paths; affine fit from {len(affine[sheet]['controls'])} explicit WGS 84 controls"
            properties["location_status"] = "cad_affine_derived_unverified"
            properties["geometry_control_rms_m"] = round(affine[sheet]["rms_error_m"], 3)
            properties["geometry_control_max_error_m"] = round(affine[sheet]["max_error_m"], 3)
            properties["geometry_control_count"] = len(affine[sheet]["controls"])
        args.apply_geojson.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("Local GNL1Z PDF vector extraction")
    print(f"PDFs: {len(pdf_paths)}; raw vector paths: {total_raw_paths:,}")
    print("Drawing coordinates: rotated PDF page points (not model units; not EPSG:4326)")
    for sheet in sorted(stats):
        values = stats[sheet]
        print(
            f"  {sheet}: pages={values['pages']}, raw_paths={values['raw_paths']:,}, "
            f"polygon_records={values['polygon_records']:,}, line_records={values['line_records']:,}, "
            f"filtered_records={values['extracted_records']:,}"
        )
    if args.local_vector_output:
        print(f"Local vector JSONL: {args.local_vector_output} ({args.local_vector_output.stat().st_size:,} bytes gzip)")
    if selections:
        print(f"WGS 84 affine-derived geometries written: {len(selections)} to {args.apply_geojson}")
        for sheet, result in sorted(affine.items()):
            print(f"  {sheet}: controls={len(result['controls'])}, control RMS={result['rms_error_m']:.3f} m, max={result['max_error_m']:.3f} m")
    else:
        print("WGS 84 transformation: not run (no supplied per-sheet GCPs and manual asset-path selections).")
        print("No facility geometry was inferred from the map-view center.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, KeyError, TypeError, RuntimeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(2) from exc
