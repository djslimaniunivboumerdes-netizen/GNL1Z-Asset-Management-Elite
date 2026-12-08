import { formatCoordinatePair, type GeoCoordinate } from "@/lib/geoNavigation";

export const GEO_QUICK_NOTES_STORAGE_KEY = "gnl1z-geo-quick-notes-v1";
export const MAX_QUICK_NOTES_PER_TARGET = 50;
export const MAX_QUICK_NOTE_LENGTH = 1000;

export interface GeoQuickNote {
  id: string;
  text: string;
  created_at: string;
}

export type GeoQuickNotesByTarget = Record<string, GeoQuickNote[]>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Keep note targets explicit so register tags, drawing candidates, and user pins never collide. */
export const geoQuickNoteTarget = {
  facility: (assetId: string) => `facility:${assetId}`,
  equipment: (tag: string) => `equipment:${tag}`,
  pin: (point: GeoCoordinate) => `pin:${formatCoordinatePair(point)}`,
};

export function readGeoQuickNotes(storage?: Pick<Storage, "getItem">): GeoQuickNotesByTarget {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    const raw = store?.getItem(GEO_QUICK_NOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const notesByTarget: GeoQuickNotesByTarget = {};
    for (const [target, value] of Object.entries(parsed)) {
      if (!target || !Array.isArray(value)) continue;
      const validNotes = value.filter((item): item is GeoQuickNote =>
        isRecord(item)
        && typeof item.id === "string"
        && typeof item.text === "string"
        && item.text.trim().length > 0
        && typeof item.created_at === "string",
      ).slice(0, MAX_QUICK_NOTES_PER_TARGET);
      if (validNotes.length) notesByTarget[target] = validNotes;
    }
    return notesByTarget;
  } catch {
    return {};
  }
}

export function writeGeoQuickNotes(
  notes: GeoQuickNotesByTarget,
  storage?: Pick<Storage, "setItem">,
): boolean {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    if (!store) return false;
    store.setItem(GEO_QUICK_NOTES_STORAGE_KEY, JSON.stringify(notes));
    return true;
  } catch {
    return false;
  }
}

export function addGeoQuickNote(
  notes: GeoQuickNotesByTarget,
  target: string,
  text: string,
  now = new Date(),
): GeoQuickNotesByTarget {
  const cleanText = text.trim().slice(0, MAX_QUICK_NOTE_LENGTH);
  if (!target.trim() || !cleanText) return notes;
  const note: GeoQuickNote = {
    id: `note-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
    text: cleanText,
    created_at: now.toISOString(),
  };
  return {
    ...notes,
    [target]: [note, ...(notes[target] ?? [])].slice(0, MAX_QUICK_NOTES_PER_TARGET),
  };
}
