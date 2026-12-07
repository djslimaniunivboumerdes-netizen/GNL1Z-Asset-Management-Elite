import { describe, expect, it } from "vitest";
import { GNL1Z_REFERENCE_POINT } from "@/lib/geoNavigation";
import {
  GEO_QUICK_NOTES_STORAGE_KEY,
  addGeoQuickNote,
  geoQuickNoteTarget,
  readGeoQuickNotes,
  writeGeoQuickNotes,
} from "@/lib/geoQuickNotes";

describe("local engineering-map quick notes", () => {
  it("uses separate stable namespaces for facility assets, equipment tags, and user pins", () => {
    expect(geoQuickNoteTarget.facility("810-I-901")).toBe("facility:810-I-901");
    expect(geoQuickNoteTarget.equipment("X01-E-501")).toBe("equipment:X01-E-501");
    expect(geoQuickNoteTarget.pin(GNL1Z_REFERENCE_POINT)).toBe("pin:35.807734, -0.266063");
  });

  it("trims and persists notes locally, then safely reads them back", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    };
    const target = geoQuickNoteTarget.equipment("X01-E-501");
    const note = addGeoQuickNote({}, target, "  Check west-side access.  ", new Date("2026-10-29T12:00:00.000Z"));

    expect(note[target][0].text).toBe("Check west-side access.");
    expect(writeGeoQuickNotes(note, storage)).toBe(true);
    expect(values.has(GEO_QUICK_NOTES_STORAGE_KEY)).toBe(true);
    expect(readGeoQuickNotes(storage)).toEqual(note);
  });

  it("ignores malformed storage and refuses empty notes", () => {
    const storage = { getItem: () => "not-json" };
    expect(readGeoQuickNotes(storage)).toEqual({});
    expect(addGeoQuickNote({}, "equipment:X01-E-501", "  ")).toEqual({});
  });
});
