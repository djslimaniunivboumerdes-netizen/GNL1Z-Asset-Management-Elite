#!/usr/bin/env python3
"""Offline validator for the western GL1Z extrusion GeoJSON package.

Uses only Python's standard library. Checks the uploaded schema, unique asset
IDs, closed polygon rings, WGS 84 coordinates, GL1Z-BOUNDARY containment, and
exclusion of GL2Z references. The supplied land boundary is authoritative.
"""
from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path
from typing import Any

REQUIRED_STRINGS = (
    "asset_id",
    "name",
    "category",
    "train_or_area",
    "sheet_ref",
    "color",
    "render_type",
)
OPTIONAL_STRINGS = ("coordinate_quality", "location_basis", "tag_status")
RENDER_TYPES = {"extrusion", "point", "piperack", "boundary"}
EXPECTED_GEOMETRY = {
    "extrusion": "Polygon",
    "point": "Point",
    "piperack": "Polygon",
    "boundary": "Polygon",
}
GEOMETRY_TYPES = {
    "Point",
    "MultiPoint",
    "LineString",
    "MultiLineString",
    "Polygon",
    "MultiPolygon",
    "GeometryCollection",
}
BOUNDARY_ID = "GL1Z-BOUNDARY"
GL2Z_RE = re.compile(r"GL\s*[-_]?\s*2Z", re.IGNORECASE)
EPSILON = 1e-12


class ValidationError(ValueError):
    """A dataset or geometry contract was violated."""


def validate_position(value: Any, path: str) -> int:
    if not isinstance(value, list) or len(value) < 2:
        raise ValidationError(f"{path}: expected a coordinate position [longitude, latitude, ...]")
    if any(isinstance(number, bool) or not isinstance(number, (int, float)) or not math.isfinite(number) for number in value):
        raise ValidationError(f"{path}: coordinate ordinates must be finite numbers")
    longitude, latitude = value[0], value[1]
    if not -180 <= longitude <= 180 or not -90 <= latitude <= 90:
        raise ValidationError(f"{path}: position is outside WGS 84 longitude/latitude bounds")
    return 1


def validate_coordinates(value: Any, path: str) -> int:
    if not isinstance(value, list) or not value:
        raise ValidationError(f"{path}: coordinate array must be non-empty")
    if len(value) >= 2 and all(isinstance(number, (int, float)) and not isinstance(number, bool) for number in value[:2]):
        return validate_position(value, path)
    return sum(validate_coordinates(child, f"{path}[{index}]") for index, child in enumerate(value))


def validate_polygon_rings(rings: Any, path: str) -> int:
    if not isinstance(rings, list) or not rings:
        raise ValidationError(f"{path}: Polygon must contain an exterior linear ring")
    positions = 0
    for ring_index, ring in enumerate(rings):
        ring_path = f"{path}[{ring_index}]"
        if not isinstance(ring, list) or len(ring) < 4:
            raise ValidationError(f"{ring_path}: polygon ring must contain at least four positions")
        for position_index, position in enumerate(ring):
            positions += validate_position(position, f"{ring_path}[{position_index}]")
        if ring[0] != ring[-1]:
            raise ValidationError(f"{ring_path}: polygon ring is not closed (first and last positions differ)")
    return positions


def validate_line(value: Any, path: str) -> int:
    if not isinstance(value, list) or len(value) < 2:
        raise ValidationError(f"{path}: line must contain at least two positions")
    return sum(validate_position(position, f"{path}[{index}]") for index, position in enumerate(value))


def validate_geometry(geometry: Any, path: str) -> tuple[int, int]:
    """Return (position_count, closed_polygon_ring_count)."""
    if not isinstance(geometry, dict) or geometry.get("type") not in GEOMETRY_TYPES:
        raise ValidationError(f"{path}: unsupported or malformed GeoJSON geometry")
    geometry_type = geometry["type"]
    if geometry_type == "GeometryCollection":
        geometries = geometry.get("geometries")
        if not isinstance(geometries, list) or not geometries:
            raise ValidationError(f"{path}.geometries: expected a non-empty array")
        counts = [validate_geometry(child, f"{path}.geometries[{index}]") for index, child in enumerate(geometries)]
        return sum(count[0] for count in counts), sum(count[1] for count in counts)
    if "coordinates" not in geometry:
        raise ValidationError(f"{path}.coordinates: missing")
    coordinates = geometry["coordinates"]
    if geometry_type == "Point":
        return validate_position(coordinates, f"{path}.coordinates"), 0
    if geometry_type == "MultiPoint":
        if not isinstance(coordinates, list) or not coordinates:
            raise ValidationError(f"{path}.coordinates: MultiPoint must contain at least one position")
        return sum(validate_position(position, f"{path}.coordinates[{index}]") for index, position in enumerate(coordinates)), 0
    if geometry_type == "LineString":
        return validate_line(coordinates, f"{path}.coordinates"), 0
    if geometry_type == "MultiLineString":
        if not isinstance(coordinates, list) or not coordinates:
            raise ValidationError(f"{path}.coordinates: MultiLineString must contain at least one line")
        return sum(validate_line(line, f"{path}.coordinates[{index}]") for index, line in enumerate(coordinates)), 0
    if geometry_type == "Polygon":
        return validate_polygon_rings(coordinates, f"{path}.coordinates"), len(coordinates)
    if not isinstance(coordinates, list) or not coordinates:
        raise ValidationError(f"{path}.coordinates: MultiPolygon must contain at least one polygon")
    position_count = 0
    ring_count = 0
    for polygon_index, rings in enumerate(coordinates):
        position_count += validate_polygon_rings(rings, f"{path}.coordinates[{polygon_index}]")
        ring_count += len(rings)
    return position_count, ring_count


def position_list(value: Any) -> list[list[float]]:
    if isinstance(value, list) and len(value) >= 2 and all(isinstance(number, (int, float)) and not isinstance(number, bool) for number in value[:2]):
        return [[float(value[0]), float(value[1])]]
    if not isinstance(value, list):
        return []
    return [position for child in value for position in position_list(child)]


def geometry_positions(geometry: dict[str, Any]) -> list[list[float]]:
    if geometry["type"] == "GeometryCollection":
        return [position for child in geometry["geometries"] for position in geometry_positions(child)]
    return position_list(geometry["coordinates"])


def geometry_lines(geometry: dict[str, Any]) -> list[list[list[float]]]:
    geometry_type = geometry["type"]
    coordinates = geometry.get("coordinates")
    if geometry_type == "LineString":
        return [coordinates]
    if geometry_type == "MultiLineString":
        return coordinates
    if geometry_type == "Polygon":
        return coordinates
    if geometry_type == "MultiPolygon":
        return [ring for polygon in coordinates for ring in polygon]
    if geometry_type == "GeometryCollection":
        return [line for child in geometry["geometries"] for line in geometry_lines(child)]
    return []


def on_segment(point: list[float], start: list[float], end: list[float]) -> bool:
    cross = (end[0] - start[0]) * (point[1] - start[1]) - (end[1] - start[1]) * (point[0] - start[0])
    return (
        abs(cross) <= EPSILON
        and min(start[0], end[0]) - EPSILON <= point[0] <= max(start[0], end[0]) + EPSILON
        and min(start[1], end[1]) - EPSILON <= point[1] <= max(start[1], end[1]) + EPSILON
    )


def ring_location(point: list[float], ring: list[list[float]]) -> int:
    """Return -1 outside, 0 on boundary, or 1 inside a linear ring."""
    inside = False
    for start, end in zip(ring, ring[1:]):
        if on_segment(point, start, end):
            return 0
        if (start[1] > point[1]) != (end[1] > point[1]):
            crossing_longitude = start[0] + ((point[1] - start[1]) * (end[0] - start[0])) / (end[1] - start[1])
            if point[0] < crossing_longitude:
                inside = not inside
    return 1 if inside else -1


def point_in_polygon(point: list[float], polygon: dict[str, Any]) -> bool:
    rings = polygon["coordinates"]
    if not rings or ring_location(point, rings[0]) < 0:
        return False
    # Polygon boundaries, including hole boundaries, are part of the closed polygon.
    return not any(ring_location(point, hole) == 1 for hole in rings[1:])


def cross2(left: list[float], right: list[float]) -> float:
    return left[0] * right[1] - left[1] * right[0]


def intersection_parameters(start: list[float], end: list[float], edge_start: list[float], edge_end: list[float]) -> list[float]:
    direction = [end[0] - start[0], end[1] - start[1]]
    edge = [edge_end[0] - edge_start[0], edge_end[1] - edge_start[1]]
    offset = [edge_start[0] - start[0], edge_start[1] - start[1]]
    denominator = cross2(direction, edge)
    clamp = lambda value: max(0.0, min(1.0, value))
    if abs(denominator) > EPSILON:
        fraction = cross2(offset, edge) / denominator
        edge_fraction = cross2(offset, direction) / denominator
        if -EPSILON <= fraction <= 1 + EPSILON and -EPSILON <= edge_fraction <= 1 + EPSILON:
            return [clamp(fraction)]
        return []
    if abs(cross2(offset, direction)) > EPSILON:
        return []
    length_squared = direction[0] ** 2 + direction[1] ** 2
    if length_squared <= EPSILON:
        return []
    first = ((edge_start[0] - start[0]) * direction[0] + (edge_start[1] - start[1]) * direction[1]) / length_squared
    second = ((edge_end[0] - start[0]) * direction[0] + (edge_end[1] - start[1]) * direction[1]) / length_squared
    low = max(0.0, min(first, second))
    high = min(1.0, max(first, second))
    return [clamp(low), clamp(high)] if low <= high + EPSILON else []


def segment_in_polygon(start: list[float], end: list[float], polygon: dict[str, Any]) -> bool:
    if not point_in_polygon(start, polygon) or not point_in_polygon(end, polygon):
        return False
    parameters = [0.0, 1.0]
    for ring in polygon["coordinates"]:
        for edge_start, edge_end in zip(ring, ring[1:]):
            parameters.extend(intersection_parameters(start, end, edge_start, edge_end))
    parameters.sort()
    unique: list[float] = []
    for value in parameters:
        if not unique or abs(value - unique[-1]) > 1e-10:
            unique.append(value)
    for left, right in zip(unique, unique[1:]):
        fraction = (left + right) / 2
        midpoint = [start[0] + (end[0] - start[0]) * fraction, start[1] + (end[1] - start[1]) * fraction]
        if not point_in_polygon(midpoint, polygon):
            return False
    return True


def geometry_within_polygon(geometry: dict[str, Any], polygon: dict[str, Any]) -> bool:
    if any(not point_in_polygon(position, polygon) for position in geometry_positions(geometry)):
        return False
    for line in geometry_lines(geometry):
        if any(not segment_in_polygon(start, end, polygon) for start, end in zip(line, line[1:])):
            return False
    return True


def contains_gl2z(value: Any) -> bool:
    if isinstance(value, str):
        return GL2Z_RE.search(value) is not None
    if isinstance(value, dict):
        return any(contains_gl2z(child) for child in value.values())
    if isinstance(value, list):
        return any(contains_gl2z(child) for child in value)
    return False


def validate(path: Path) -> tuple[int, int, int, int]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise ValidationError(f"could not read valid UTF-8 JSON: {exc}") from exc

    if not isinstance(data, dict) or data.get("type") != "FeatureCollection" or not isinstance(data.get("features"), list):
        raise ValidationError("root must be a GeoJSON FeatureCollection with a features array")
    if "crs" in data:
        raise ValidationError("legacy GeoJSON `crs` metadata is not allowed; coordinates must use RFC 7946 WGS 84")
    if not data["features"]:
        raise ValidationError("facility FeatureCollection must not be empty")

    seen_asset_ids: set[str] = set()
    total_positions = 0
    closed_rings = 0
    boundary_features: list[dict[str, Any]] = []
    validated_features: list[tuple[str, dict[str, Any], dict[str, Any]]] = []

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
        for key in OPTIONAL_STRINGS:
            if key in properties and (not isinstance(properties[key], str) or not properties[key].strip()):
                raise ValidationError(f"{label}.properties.{key}: expected a non-empty string when provided")

        asset_id = properties["asset_id"]
        if asset_id in seen_asset_ids:
            raise ValidationError(f"{label}: duplicate asset_id {asset_id!r}")
        seen_asset_ids.add(asset_id)
        if contains_gl2z(properties):
            raise ValidationError(f"{label}: GL2Z is outside the western GL1Z scope")
        if properties["render_type"] not in RENDER_TYPES:
            raise ValidationError(f"{label}.properties.render_type: unsupported render type")
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", properties["color"]):
            raise ValidationError(f"{label}.properties.color: expected a six-digit hexadecimal color")
        height = properties.get("height_m")
        min_height = properties.get("min_height_m")
        if isinstance(height, bool) or not isinstance(height, (int, float)) or not math.isfinite(height) or height < 0:
            raise ValidationError(f"{label}.properties.height_m: expected a finite non-negative number")
        if isinstance(min_height, bool) or not isinstance(min_height, (int, float)) or not math.isfinite(min_height) or min_height < 0 or min_height > height:
            raise ValidationError(f"{label}.properties.min_height_m: expected a finite non-negative number no greater than height_m")

        geometry = feature.get("geometry")
        if geometry is None:
            raise ValidationError(f"{label}.geometry: null geometry is not allowed")
        positions, rings = validate_geometry(geometry, f"{label}.geometry")
        expected_type = EXPECTED_GEOMETRY[properties["render_type"]]
        if geometry.get("type") != expected_type:
            raise ValidationError(f"{label}: render_type {properties['render_type']!r} requires {expected_type} geometry")
        total_positions += positions
        closed_rings += rings
        validated_features.append((asset_id, properties, geometry))
        if asset_id == BOUNDARY_ID:
            if properties["render_type"] != "boundary" or geometry.get("type") != "Polygon":
                raise ValidationError(f"{BOUNDARY_ID} must be a Polygon with render_type boundary")
            boundary_features.append(geometry)
        elif properties["render_type"] == "boundary":
            raise ValidationError(f"{label}: unexpected boundary feature {asset_id!r}; preserve {BOUNDARY_ID}")

    if len(boundary_features) != 1:
        raise ValidationError(f"expected exactly one authoritative {BOUNDARY_ID} Polygon; found {len(boundary_features)}")
    boundary = boundary_features[0]
    for asset_id, _, geometry in validated_features:
        if asset_id == BOUNDARY_ID:
            continue
        if not geometry_within_polygon(geometry, boundary):
            raise ValidationError(f"{asset_id}: geometry extends outside the supplied {BOUNDARY_ID} land polygon")

    return len(data["features"]), total_positions, closed_rings, len(seen_asset_ids)


def main() -> int:
    if len(sys.argv) != 2:
        print(f"Usage: {Path(sys.argv[0]).name} <facility.geojson>", file=sys.stderr)
        return 2
    path = Path(sys.argv[1])
    try:
        feature_count, position_count, ring_count, unique_ids = validate(path)
    except ValidationError as exc:
        print(f"INVALID: {exc}", file=sys.stderr)
        return 1

    print(
        f"VALID western GL1Z package: {feature_count} features; {position_count} WGS 84 positions; "
        f"{ring_count} closed polygon rings; {unique_ids} unique asset IDs; all non-boundary features "
        f"contained within the authoritative {BOUNDARY_ID}; GL2Z excluded."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
