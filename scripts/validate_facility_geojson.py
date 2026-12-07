#!/usr/bin/env python3
"""Offline validator for the GNL1Z facility GeoJSON handoff.

Uses only Python's standard library. The script reads one local file and makes
no network requests. Null feature geometries are accepted for the pre-QGIS
starter; non-null geometries must contain finite WGS 84 lon/lat positions.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Any

CATEGORIES = {
    "liquefaction",
    "storage",
    "utilities",
    "piping",
    "marine_jetty",
    "admin_safety",
}
HEIGHT_SOURCES = {"placeholder", "drawing_verified"}
REQUIRED_STRINGS = (
    "asset_id",
    "name",
    "category",
    "sheet_ref",
    "height_source",
    "notes",
    "location_source",
    "location_status",
    "identity_status",
    "register_verification",
)
GEOMETRY_TYPES = {
    "Point",
    "MultiPoint",
    "LineString",
    "MultiLineString",
    "Polygon",
    "MultiPolygon",
    "GeometryCollection",
}


class ValidationError(ValueError):
    pass


def validate_position(value: Any, path: str) -> int:
    if not isinstance(value, list) or len(value) < 2:
        raise ValidationError(f"{path}: expected a coordinate position [longitude, latitude, ...]")
    if any(isinstance(n, bool) or not isinstance(n, (int, float)) or not math.isfinite(n) for n in value):
        raise ValidationError(f"{path}: coordinate ordinates must be finite numbers")
    lon, lat = value[0], value[1]
    if not -180 <= lon <= 180 or not -90 <= lat <= 90:
        raise ValidationError(f"{path}: position is outside WGS 84 longitude/latitude bounds")
    return 1


def validate_coordinates(value: Any, path: str) -> int:
    if not isinstance(value, list) or not value:
        raise ValidationError(f"{path}: coordinate array must be a non-empty array")
    if len(value) >= 2 and all(isinstance(n, (int, float)) and not isinstance(n, bool) for n in value[:2]):
        return validate_position(value, path)
    return sum(validate_coordinates(child, f"{path}[{index}]") for index, child in enumerate(value))


def validate_geometry(geometry: Any, path: str) -> int:
    if geometry is None:
        return 0
    if not isinstance(geometry, dict) or geometry.get("type") not in GEOMETRY_TYPES:
        raise ValidationError(f"{path}: unsupported or malformed GeoJSON geometry")
    if geometry["type"] == "GeometryCollection":
        geometries = geometry.get("geometries")
        if not isinstance(geometries, list):
            raise ValidationError(f"{path}.geometries: expected an array")
        return sum(validate_geometry(child, f"{path}.geometries[{index}]") for index, child in enumerate(geometries))
    if "coordinates" not in geometry:
        raise ValidationError(f"{path}.coordinates: missing")
    return validate_coordinates(geometry["coordinates"], f"{path}.coordinates")


def validate(path: Path) -> tuple[int, int, int, int]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise ValidationError(f"could not read valid UTF-8 JSON: {exc}") from exc

    if not isinstance(data, dict) or data.get("type") != "FeatureCollection" or not isinstance(data.get("features"), list):
        raise ValidationError("root must be a GeoJSON FeatureCollection with a features array")
    if "crs" in data:
        raise ValidationError("legacy GeoJSON `crs` metadata is not allowed; export RFC 7946 WGS 84 coordinates")

    seen: set[str] = set()
    null_geometries = 0
    positions = 0
    placeholders = 0
    for index, feature in enumerate(data["features"]):
        label = f"features[{index}]"
        if not isinstance(feature, dict) or feature.get("type") != "Feature":
            raise ValidationError(f"{label}: expected a GeoJSON Feature")
        properties = feature.get("properties")
        if not isinstance(properties, dict):
            raise ValidationError(f"{label}.properties: expected an object")
        for key in REQUIRED_STRINGS:
            if not isinstance(properties.get(key), str) or not properties[key].strip():
                raise ValidationError(f"{label}.properties.{key}: required non-empty string")
        asset_id = properties["asset_id"]
        if asset_id in seen:
            raise ValidationError(f"{label}: duplicate asset_id {asset_id!r}")
        seen.add(asset_id)
        if properties["category"] not in CATEGORIES:
            raise ValidationError(f"{label}.properties.category: unsupported category")
        height = properties.get("height_m")
        if isinstance(height, bool) or not isinstance(height, (int, float)) or not math.isfinite(height) or height < 0:
            raise ValidationError(f"{label}.properties.height_m: expected a finite non-negative number")
        if properties["height_source"] not in HEIGHT_SOURCES:
            raise ValidationError(f"{label}.properties.height_source: expected placeholder or drawing_verified")
        if feature.get("geometry") is None:
            null_geometries += 1
        positions += validate_geometry(feature.get("geometry"), f"{label}.geometry")
        placeholders += properties["height_source"] == "placeholder"

    if not data["features"]:
        raise ValidationError("features array must not be empty")
    return len(data["features"]), null_geometries, positions, placeholders


def main() -> int:
    if len(sys.argv) != 2:
        print(f"Usage: {Path(sys.argv[0]).name} <facility.geojson>", file=sys.stderr)
        return 2
    path = Path(sys.argv[1])
    try:
        feature_count, null_geometries, position_count, placeholders = validate(path)
    except ValidationError as exc:
        print(f"INVALID: {exc}", file=sys.stderr)
        return 1

    print(f"VALID schema: {feature_count} features; {position_count} coordinate positions; {placeholders} placeholder heights.")
    if null_geometries:
        print(f"PENDING digitization: {null_geometries} feature(s) have geometry:null; no asset footprint is drawn for them.")
    if position_count == 0:
        print("PENDING georeferencing: no WGS 84 coordinates are present; this is valid for the starter only.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
