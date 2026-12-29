"""Unit tests for safe per-sheet affine extraction prerequisites."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from extract_gnl1z_cad_vectors import (
    GEOMETRY_TARGET_IDS,
    REFERENCE_VIEW,
    TARGET_SHEETS,
    fit_affine_by_sheet,
)


def make_controls(sheet: str, base_lon: float, base_lat: float) -> list[dict[str, object]]:
    return [
        {"control_id": f"{sheet}-GCP-{index}", "sheet": sheet, "x": x, "y": y,
         "longitude": base_lon + dx, "latitude": base_lat + dy}
        for index, (x, y, dx, dy) in enumerate(
            [(0, 0, 0, 0), (100, 0, 0.001, 0), (0, 100, 0, 0.001)],
            start=1,
        )
    ]


class AffineControlsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.controls_path = Path(self.temp_dir.name) / "controls.json"

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def write_controls(self, points: list[dict[str, object]]) -> None:
        self.controls_path.write_text(json.dumps({"control_points": points}), encoding="utf-8")

    def test_each_selected_sheet_has_independent_controls_not_asset_id_anchors(self) -> None:
        points = (
            make_controls("30-1", -0.270, 35.800)
            + make_controls("30-810-2", -0.250, 35.810)
            + make_controls("30-040-1", -0.280, 35.805)
        )
        self.write_controls(points)

        transforms = fit_affine_by_sheet(self.controls_path)

        self.assertEqual(set(transforms), {"30-1", "30-810-2", "30-040-1"})
        self.assertTrue(all(len(transform["controls"]) == 3 for transform in transforms.values()))
        self.assertTrue(all("control_id" in control and "asset_id" not in control for transform in transforms.values() for control in transform["controls"]))

    def test_rejects_collinear_controls(self) -> None:
        points = [
            {"control_id": f"GCP-{index}", "sheet": "30-1", "x": index, "y": index * 2,
             "longitude": -0.27 + index * 0.001, "latitude": 35.80 + index * 0.002}
            for index in range(3)
        ]
        self.write_controls(points)
        with self.assertRaisesRegex(ValueError, "collinear or duplicated"):
            fit_affine_by_sheet(self.controls_path)

    def test_rejects_the_supplied_map_view_center_as_a_control(self) -> None:
        points = make_controls("30-1", -0.270, 35.800)
        points[0]["longitude"], points[0]["latitude"] = REFERENCE_VIEW
        self.write_controls(points)
        with self.assertRaisesRegex(ValueError, "map-view center is context only"):
            fit_affine_by_sheet(self.controls_path)

    def test_geometry_allowlist_is_only_the_five_review_targets(self) -> None:
        self.assertEqual(GEOMETRY_TARGET_IDS, {
            "810-I-901", "810-I-902", "810-I-903", "LNG-LOADING-DOCK", "SEA-WATER-STATION",
        })
        self.assertEqual(TARGET_SHEETS, {
            "810-I-901": "30-1", "810-I-902": "30-1", "810-I-903": "30-1",
            "LNG-LOADING-DOCK": "30-810-2", "SEA-WATER-STATION": "30-040-1",
        })


if __name__ == "__main__":
    unittest.main()
