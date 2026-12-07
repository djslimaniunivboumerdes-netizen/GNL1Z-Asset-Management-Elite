#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inputPath = path.resolve(process.argv[2] ?? path.join(ROOT, "src/data/gnl1z_facility.geojson"));
const outputPath = path.resolve(process.argv[3] ?? path.join(ROOT, "supabase/seed/facility_assets.sql"));

function quoteText(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replaceAll("'", "''")}'`;
}

function quoteNumber(value) {
  if (value === null || value === undefined || value === "") return "NULL";
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error(`Expected a non-negative number, received ${value}`);
  return String(number);
}

function quoteJson(value) {
  return `${quoteText(JSON.stringify(value))}::jsonb`;
}

const collection = JSON.parse(fs.readFileSync(inputPath, "utf8"));
if (collection.type !== "FeatureCollection" || !Array.isArray(collection.features) || collection.features.length === 0) {
  throw new Error(`${inputPath} must contain a non-empty GeoJSON FeatureCollection`);
}

const seen = new Set();
const rows = collection.features.map((feature, index) => {
  const properties = feature?.properties;
  if (feature?.type !== "Feature" || !properties || typeof properties.asset_id !== "string") {
    throw new Error(`Feature ${index + 1} is missing asset_id`);
  }
  if (seen.has(properties.asset_id)) throw new Error(`Duplicate asset_id: ${properties.asset_id}`);
  seen.add(properties.asset_id);

  const dimensions = {
    height_m: properties.height_m ?? null,
    height_source: properties.height_source ?? "placeholder",
  };
  const geometrySql = feature.geometry === null ? "NULL" : quoteJson(feature.geometry);
  const values = [
    quoteText(properties.asset_id),
    quoteText(properties.name),
    quoteText(properties.category),
    quoteText(properties.sheet_ref ?? ""),
    quoteNumber(properties.height_m),
    quoteText(properties.height_source ?? "placeholder"),
    quoteNumber(properties.capacity_value),
    quoteText(properties.capacity_unit),
    quoteText(properties.service_description),
    quoteJson(dimensions),
    geometrySql,
    quoteText(properties.geometry_source),
    quoteJson(properties),
    quoteText(properties.integrity_status ?? "unknown"),
    quoteText(properties.integrity_notes ?? ""),
    quoteJson(properties.user_metadata ?? {}),
  ];
  return `  (${values.join(", ")})`;
});

const sql = `-- Generated from ${path.relative(ROOT, inputPath)}; do not edit by hand.\n-- Re-run: node scripts/generate-facility-assets-seed.mjs\n-- ON CONFLICT DO NOTHING preserves existing operational edits and GIS records.\n\ninsert into public.facility_assets (\n  asset_id, name, category, sheet_ref, height_m, height_source,\n  capacity_value, capacity_unit, service_description, dimensions,\n  geometry, geometry_source, source_properties, integrity_status,\n  integrity_notes, user_metadata\n) values\n${rows.join(",\n")}\non conflict (asset_id) do nothing;\n`;

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, sql, "utf8");
console.log(`Generated ${rows.length} idempotent facility_assets seed rows: ${outputPath}`);
