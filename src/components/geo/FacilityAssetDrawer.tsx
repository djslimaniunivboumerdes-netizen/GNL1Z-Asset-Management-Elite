import { useEffect, useState } from "react";
import { AlertTriangle, Box, CheckCircle2, Copy, Database, MapPin, Ruler, Save, Share2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetContent,
} from "@/components/ui/sheet";
import { useI18n } from "@/contexts/I18nContext";
import type { Equipment } from "@/data";
import type { FacilityInspectionNote, FacilityAuditUpdate } from "@/lib/facilityAssetPersistence";
import type { FacilityAssetFeature, FacilityIntegrityStatus } from "@/lib/facilityGeoJson";
import { formatCoordinatePair, type GeoCoordinate } from "@/lib/geoNavigation";
import type { GeoQuickNote } from "@/lib/geoQuickNotes";

export type FacilityPersistenceState = "loading" | "connected" | "offline" | "error";

interface FacilityAssetDrawerProps {
  asset: FacilityAssetFeature | null;
  equipment?: Equipment | null;
  pin?: GeoCoordinate | null;
  quickNotes?: GeoQuickNote[];
  persistenceState: FacilityPersistenceState;
  inspectionNotes: FacilityInspectionNote[];
  inspectionNotesError: string;
  isSaving: boolean;
  isAddingNote: boolean;
  onSaveAudit: (update: FacilityAuditUpdate) => Promise<void>;
  onAddInspectionNote: (note: string, status: FacilityIntegrityStatus) => Promise<void>;
  onAddQuickNote?: (note: string) => void;
  onShare?: () => void;
  onClearPin?: () => void;
  onClose: () => void;
}

const INTEGRITY_STATUSES: FacilityIntegrityStatus[] = [
  "unknown",
  "acceptable",
  "monitor",
  "repair_required",
  "critical",
];

function displayValue(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) ?? "—";
  } catch {
    return String(value);
  }
}

function displayDate(value: string | null | undefined, lang: string): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB");
}

function parseMetadataObject(value: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("User metadata must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function areaTrainLabel(asset: FacilityAssetFeature | null, equipment: Equipment | null, lang: string): string {
  if (equipment) {
    const isTrainUnit = /^X\d{2}$/i.test(equipment.unit);
    const unit = isTrainUnit
      ? `${lang === "fr" ? "Train" : "Train"} ${equipment.unit}`
      : `${lang === "fr" ? "Unité" : "Unit"} ${equipment.unit}`;
    return `${unit} · ${equipment.section}`;
  }
  const assetId = asset?.properties.asset_id ?? "";
  const train = /^TRAIN-(\d+)$/i.exec(assetId);
  if (train) return `${lang === "fr" ? "Train" : "Train"} ${train[1]}`;
  return asset?.properties.category.replace(/_/g, " ") ?? "—";
}

function propertyValue(properties: FacilityAssetFeature["properties"] | undefined, key: string): unknown {
  if (!properties) return undefined;
  return (properties as unknown as Record<string, unknown>)[key];
}

export function FacilityAssetDrawer({
  asset,
  equipment = null,
  pin = null,
  quickNotes = [],
  persistenceState,
  inspectionNotes,
  inspectionNotesError,
  isSaving,
  isAddingNote,
  onSaveAudit,
  onAddInspectionNote,
  onAddQuickNote,
  onShare,
  onClearPin,
  onClose,
}: FacilityAssetDrawerProps) {
  const { lang } = useI18n();
  const L = (en: string, fr: string) => lang === "fr" ? fr : en;
  const geometryType = asset?.geometry?.type ?? null;
  const properties = asset?.properties;
  const auditProperties = properties
    ? Object.entries(properties).filter(([key]) => key !== "name" && key !== "asset_id")
    : [];
  const itemTag = properties?.asset_id ?? equipment?.tag ?? (pin ? L("USER PIN", "POINT UTILISATEUR") : "");
  const title = properties?.name ?? equipment?.name_en ?? equipment?.name ?? (pin ? L("Coordinate pin", "Point de coordonnées") : "");
  const selectionKey = properties?.asset_id ?? equipment?.tag ?? (pin ? formatCoordinatePair(pin) : "closed");
  const elevation = propertyValue(properties, "elevation_m");
  const [integrityStatus, setIntegrityStatus] = useState<FacilityIntegrityStatus>("unknown");
  const [integrityNotes, setIntegrityNotes] = useState("");
  const [metadataDraft, setMetadataDraft] = useState("{}");
  const [inspectionNoteDraft, setInspectionNoteDraft] = useState("");
  const [quickNoteDraft, setQuickNoteDraft] = useState("");
  const [actionError, setActionError] = useState("");
  const [quickNoteError, setQuickNoteError] = useState("");

  useEffect(() => {
    setIntegrityStatus(properties?.integrity_status ?? "unknown");
    setIntegrityNotes(properties?.integrity_notes ?? "");
    setMetadataDraft(JSON.stringify(properties?.user_metadata ?? {}, null, 2));
    setInspectionNoteDraft("");
    setQuickNoteDraft("");
    setActionError("");
    setQuickNoteError("");
  }, [selectionKey, properties?.integrity_status, properties?.integrity_notes, properties?.user_metadata]);

  const saveAudit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionError("");
    try {
      const userMetadata = parseMetadataObject(metadataDraft);
      await onSaveAudit({
        integrity_status: integrityStatus,
        integrity_notes: integrityNotes,
        user_metadata: userMetadata,
      });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : L("The audit update could not be saved.", "La mise à jour d'audit n'a pas pu être enregistrée."));
    }
  };

  const addInspectionNote = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = inspectionNoteDraft.trim();
    if (!note) return;
    setActionError("");
    try {
      await onAddInspectionNote(note, integrityStatus);
      setInspectionNoteDraft("");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : L("The inspection note could not be added.", "La note d'inspection n'a pas pu être ajoutée."));
    }
  };

  const addQuickNote = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = quickNoteDraft.trim();
    if (!note || !onAddQuickNote) return;
    onAddQuickNote(note);
    setQuickNoteDraft("");
    setQuickNoteError("");
  };

  const persistenceMessage = persistenceState === "connected"
    ? L("Supabase connected · audit fields save to facility_assets; inspection notes are append-only.", "Supabase connecté · les champs d'audit sont enregistrés dans facility_assets ; les notes d'inspection sont ajoutées sans modification ultérieure.")
    : persistenceState === "loading"
      ? L("Checking Supabase. Local facility data remains available.", "Vérification de Supabase. Les données locales de l'usine restent disponibles.")
      : persistenceState === "error"
        ? L("Supabase is unavailable. Audit changes stay in this browser session.", "Supabase est indisponible. Les modifications d'audit restent dans cette session du navigateur.")
        : L("Offline mode · audit edits stay in this browser session.", "Mode hors ligne · les modifications d'audit restent dans cette session du navigateur.");

  const unlocated = !asset?.geometry;
  const estimatedGeometry = Boolean(
    asset?.geometry
    && properties?.render_type !== "boundary"
    && !/survey(?:ed)?|verified/i.test(properties?.coordinate_quality ?? ""),
  );
  const statusLabel = pin
    ? L("User pin · not an equipment location", "Point utilisateur · pas une position d'équipement")
    : estimatedGeometry
      ? L("Approximate location · not survey-verified", "Position approximative · non vérifiée par levé")
      : unlocated
        ? L("Location not digitized", "Localisation non numérisée")
        : L("Geometry loaded", "Géométrie chargée");

  return (
    <Sheet open={Boolean(asset || equipment || pin)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        side="right"
        aria-label={L("Map item details", "Détails de l'élément cartographique")}
        data-geo-details="true"
        className="geo-details-sheet w-[min(100vw,30rem)] max-w-none overflow-y-auto p-4 sm:p-5"
      >
        <SheetHeader className="pr-9 text-left">
          <p className="font-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-primary">
            {pin ? L("Map pin", "Point cartographique") : equipment ? L("Equipment register", "Registre des équipements") : L("Facility asset", "Actif de l'usine")}
          </p>
          <SheetTitle className="break-words text-lg leading-tight">{title}</SheetTitle>
          <SheetDescription className="font-mono text-[11px]">
            {itemTag}{equipment ? ` · ${equipment.type.name}` : properties ? ` · ${properties.category.replace(/_/g, " ")}` : ""}
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium ${pin ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-800 dark:text-cyan-200" : estimatedGeometry || unlocated ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"}`}>
            {pin ? <MapPin className="h-3 w-3" /> : estimatedGeometry ? <AlertTriangle className="h-3 w-3" /> : unlocated ? <XCircle className="h-3 w-3" /> : <CheckCircle2 className="h-3 w-3" />}
            {statusLabel}
          </span>
          {equipment && !asset && <span className="rounded-full border border-border px-2.5 py-1 text-[10px] text-muted-foreground">{L("Register record only", "Registre uniquement")}</span>}
        </div>

        {pin && (
          <div className="mt-3 rounded-lg border border-cyan-500/25 bg-cyan-500/5 px-3 py-2.5">
            <p className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">{L("Dropped coordinate · WGS 84", "Coordonnée déposée · WGS 84")}</p>
            <p className="mt-1 font-mono text-sm tabular-nums">{formatCoordinatePair(pin)}</p>
          </div>
        )}

        <dl className="mt-3 grid grid-cols-2 gap-2">
          <div className="min-w-0 rounded-lg border border-border bg-muted/20 p-2.5">
            <dt className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">{L("Area / train", "Zone / train")}</dt>
            <dd className="mt-1 break-words text-xs font-medium">{areaTrainLabel(asset, equipment, lang)}</dd>
          </div>
          <div className="min-w-0 rounded-lg border border-border bg-muted/20 p-2.5">
            <dt className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">{L("Elevation", "Élévation")}</dt>
            <dd className="mt-1 break-words font-mono text-xs">{typeof elevation === "number" ? `${elevation} m` : L("Not supplied", "Non fournie")}</dd>
          </div>
          <div className="min-w-0 rounded-lg border border-border bg-muted/20 p-2.5">
            <dt className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">{L("Sheet reference", "Référence du plan")}</dt>
            <dd className="mt-1 break-words font-mono text-[10px] leading-relaxed">{properties?.sheet_ref ?? L("Not in equipment register", "Absente du registre")}</dd>
          </div>
          <div className="min-w-0 rounded-lg border border-border bg-muted/20 p-2.5">
            <dt className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">{L("Unit / section", "Unité / section")}</dt>
            <dd className="mt-1 break-words text-[10px] leading-relaxed">{equipment ? `${equipment.unit} · ${equipment.section}` : properties?.category.replace(/_/g, " ") ?? L("Coordinate only", "Coordonnée uniquement")}</dd>
          </div>
        </dl>

        {properties && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-border/80 px-3 py-2">
            <span className="flex items-center gap-2 text-[10px] text-muted-foreground"><Ruler className="h-3.5 w-3.5" />{L("Model height", "Hauteur du modèle")}</span>
            <span className="font-mono text-[10px] tabular-nums">{properties.height_m} m · {properties.height_source === "placeholder" ? L("placeholder", "provisoire") : L("drawing-verified", "vérifiée sur plan")}</span>
          </div>
        )}

        {estimatedGeometry && !pin && (
          <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
            {L("The supplied footprint is approximate. Check its coordinate-quality and location-basis properties; containment within the land boundary does not make it survey-verified.", "L'emprise fournie est approximative. Vérifiez les propriétés de qualité et de base de localisation ; son inclusion dans le périmètre terrestre ne la rend pas vérifiée par levé.")}
          </p>
        )}
        {unlocated && !pin && (
          <p className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
            {L("This record has no map geometry. It stays searchable but cannot be focused on the map.", "Cet enregistrement n'a pas de géométrie cartographique. Il reste consultable mais ne peut pas être ciblé sur la carte.")}
          </p>
        )}

        <div className="mt-3 flex gap-2">
          {onShare && (
            <Button type="button" size="sm" variant="outline" className="h-9 flex-1 text-[11px]" onClick={onShare}>
              <Share2 className="h-3.5 w-3.5" />{L("Copy direct link", "Copier le lien direct")}
            </Button>
          )}
          {pin && onClearPin && (
            <Button type="button" size="sm" variant="ghost" className="h-9 text-[11px]" onClick={onClearPin}>
              {L("Remove pin", "Retirer le point")}
            </Button>
          )}
        </div>

        <section className="mt-4 rounded-lg border border-primary/20 bg-card p-3" aria-label={L("Quick notes", "Notes rapides")}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[10px] font-semibold uppercase tracking-wider">{L("Quick notes", "Notes rapides")}</h3>
            <span className="text-[9px] text-muted-foreground">{L("Saved on this device", "Enregistrées sur cet appareil")}</span>
          </div>
          <form className="mt-2 space-y-2" onSubmit={addQuickNote}>
            <label className="sr-only" htmlFor="geo-quick-note">{L("Quick note", "Note rapide")}</label>
            <textarea
              id="geo-quick-note"
              aria-label={L("Quick note", "Note rapide")}
              value={quickNoteDraft}
              onChange={(event) => setQuickNoteDraft(event.target.value)}
              maxLength={1000}
              rows={2}
              placeholder={L("Add a field note…", "Ajouter une note terrain…")}
              className="w-full resize-none rounded-md border border-input bg-background p-2 text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <div className="flex items-center justify-between gap-2">
              <p className="text-[9px] text-muted-foreground">{L("Local note · not a controlled inspection record", "Note locale · pas un dossier d'inspection contrôlé")}</p>
              <Button type="submit" size="sm" className="h-8 shrink-0 text-[10px]" disabled={!quickNoteDraft.trim() || !onAddQuickNote}>
                <Save className="h-3 w-3" />{L("Save note", "Enregistrer")}
              </Button>
            </div>
          </form>
          {quickNoteError && <p className="mt-2 text-[10px] text-destructive" role="alert">{quickNoteError}</p>}
          {quickNotes.length > 0 && (
            <ul className="mt-3 space-y-2 border-t border-border pt-2">
              {quickNotes.slice(0, 4).map((note) => (
                <li key={note.id} className="rounded-md bg-muted/30 px-2.5 py-2">
                  <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">{note.text}</p>
                  <p className="mt-1 font-mono text-[9px] text-muted-foreground">{displayDate(note.created_at, lang)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {asset && properties && (
          <details className="mt-4 rounded-lg border border-border bg-muted/10 p-3">
            <summary className="cursor-pointer select-none text-xs font-semibold">{L("Engineering provenance & audit", "Provenance d'ingénierie et audit")}</summary>
            <div className="mt-3 space-y-3">
              {properties.height_source === "placeholder" ? (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3" role="status">
                  <p className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    {L("Visual-only height placeholder — not an engineering value", "Hauteur provisoire visuelle — pas une valeur d'ingénierie")}
                  </p>
                  <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                    {L("Confirm dimensions from an approved drawing before engineering, safety, or operational use.", "Confirmez les dimensions sur un plan approuvé avant tout usage d'ingénierie, de sécurité ou d'exploitation.")}
                  </p>
                </div>
              ) : (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3" role="status">
                  <p className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    {L("Height marked drawing-verified", "Hauteur indiquée comme vérifiée sur plan")}
                  </p>
                  <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                    {L("Verify the cited revision and dimension on the controlled drawing before relying on it.", "Vérifiez la révision et la cote sur le plan contrôlé avant de vous y fier.")}
                  </p>
                </div>
              )}

              <div className={`rounded-lg border p-3 ${geometryType ? "border-cyan-500/30 bg-cyan-500/5" : "border-amber-500/30 bg-amber-500/5"}`}>
                <p className="flex items-center gap-2 text-xs font-semibold">
                  {geometryType ? <MapPin className="h-4 w-4 text-cyan-700 dark:text-cyan-300" /> : <XCircle className="h-4 w-4 text-amber-700 dark:text-amber-300" />}
                  {geometryType
                    ? estimatedGeometry
                      ? `${L("Approximate geometry · not field-surveyed", "Géométrie approximative · non levée")} · ${geometryType}`
                      : `${L("Geometry present", "Géométrie présente")} · ${geometryType}`
                    : L("No asset geometry", "Aucune géométrie d'actif")}
                </p>
                <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                  {geometryType
                    ? estimatedGeometry
                      ? (properties.location_basis
                        ? `${L("Location basis", "Base de localisation")}: ${properties.location_basis}`
                        : L("This supplied geometry is approximate and is not independently survey-verified.", "Cette géométrie fournie est approximative et n'est pas vérifiée par un levé indépendant."))
                      : properties.geometry_source === "cad_affine_derived"
                        ? L("CAD-affine-derived geometry is not field-surveyed. Review control residuals and source drawings.", "La géométrie issue d'une transformation affine CAO n'est pas levée sur le terrain. Vérifiez les résidus de contrôle et les plans sources.")
                        : L("Geometry is not independently survey-verified unless the location status and source say so.", "La géométrie n'est pas vérifiée par levé indépendant, sauf indication explicite de la source et du statut.")
                    : L("No equipment coordinate or footprint is available for this record.", "Aucune coordonnée ni emprise d'équipement n'est disponible pour cet enregistrement.")}
                </p>
              </div>

              {/^(810-I-90[1-3]|070-D-204|LIGHT-TOWER-0[1-4])$/.test(properties.asset_id) && (
                <div className="rounded-lg border border-indigo-500/25 bg-indigo-500/5 p-3">
                  <p className="flex items-center gap-2 text-xs font-semibold text-indigo-800 dark:text-indigo-200">
                    <Box className="h-4 w-4" />{L("Procedural 3D landmark", "Repère 3D procédural")}
                  </p>
                  <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                    {L("Schematic geometry is rendered only when a feature has coordinates. Footprint scale is illustrative; placeholder heights remain flagged.", "La géométrie schématique est affichée uniquement si l'entité a des coordonnées. L'échelle est illustrative ; les hauteurs provisoires restent signalées.")}
                  </p>
                </div>
              )}

              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                <p className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                  <Box className="h-4 w-4 shrink-0" /> {L("Equipment register cross-check", "Vérification du registre des équipements")}
                </p>
                <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{properties.register_verification}</p>
                <p className="mt-2 text-[10px] font-medium text-amber-800 dark:text-amber-200">
                  {L("DS-00-000-001 Rev 3 verification is pending; the controlled list was not supplied.", "Vérification de DS-00-000-001 Rév. 3 en attente ; la liste contrôlée n'a pas été fournie.")}
                </p>
              </div>

              <section className="rounded-lg border border-primary/20 bg-card p-3" aria-label={L("Integrity and inspection records", "État d'intégrité et inspections")}>
                <div className="flex items-start gap-2">
                  <Database className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <p className="text-[10px] leading-relaxed text-muted-foreground">{persistenceMessage}</p>
                </div>
                <form className="mt-3 space-y-3" onSubmit={saveAudit}>
                  <label className="grid gap-1 text-xs font-medium">
                    {L("Integrity status", "État d'intégrité")}
                    <select
                      aria-label={L("Integrity status", "État d'intégrité")}
                      value={integrityStatus}
                      onChange={(event) => setIntegrityStatus(event.target.value as FacilityIntegrityStatus)}
                      className="h-9 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {INTEGRITY_STATUSES.map((status) => (
                        <option key={status} value={status}>{status.replace(/_/g, " ")}</option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs font-medium">
                    {L("Integrity summary / notes", "Résumé / notes d'intégrité")}
                    <textarea
                      aria-label={L("Integrity summary / notes", "Résumé / notes d'intégrité")}
                      value={integrityNotes}
                      onChange={(event) => setIntegrityNotes(event.target.value)}
                      maxLength={10000}
                      rows={3}
                      className="resize-y rounded-md border border-input bg-background p-2 text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-medium">
                    {L("User-provided metadata (JSON object)", "Métadonnées utilisateur (objet JSON)")}
                    <textarea
                      aria-label={L("User-provided metadata (JSON object)", "Métadonnées utilisateur (objet JSON)")}
                      value={metadataDraft}
                      onChange={(event) => setMetadataDraft(event.target.value)}
                      rows={4}
                      spellCheck={false}
                      className="resize-y rounded-md border border-input bg-background p-2 font-mono text-[10px] leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </label>
                  <Button type="submit" size="sm" className="w-full" disabled={isSaving || persistenceState === "loading"}>
                    <Save className="h-3.5 w-3.5" />
                    {isSaving ? L("Saving…", "Enregistrement…") : persistenceState === "connected" ? L("Save audit changes", "Enregistrer les modifications d'audit") : L("Keep changes in this session", "Garder les modifications dans cette session")}
                  </Button>
                </form>
                <form className="mt-4 space-y-2 border-t border-border pt-3" onSubmit={addInspectionNote}>
                  <label className="grid gap-1 text-xs font-medium">
                    {L("Add inspection note", "Ajouter une note d'inspection")}
                    <textarea
                      aria-label={L("Add inspection note", "Ajouter une note d'inspection")}
                      value={inspectionNoteDraft}
                      onChange={(event) => setInspectionNoteDraft(event.target.value)}
                      maxLength={10000}
                      rows={2}
                      className="resize-y rounded-md border border-input bg-background p-2 text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </label>
                  <Button type="submit" variant="outline" size="sm" className="w-full" disabled={isAddingNote || !inspectionNoteDraft.trim()}>
                    {isAddingNote ? L("Adding note…", "Ajout de la note…") : L("Add append-only note", "Ajouter une note non modifiable")}
                  </Button>
                </form>
                {actionError && <p className="mt-2 text-[10px] text-destructive" role="alert">{actionError}</p>}
                {inspectionNotesError && <p className="mt-2 text-[10px] text-destructive" role="status">{inspectionNotesError}</p>}
                <div className="mt-4 border-t border-border pt-3">
                  <h3 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{L("Inspection note history", "Historique des notes d'inspection")}</h3>
                  {inspectionNotes.length ? (
                    <ul className="mt-2 space-y-2">
                      {inspectionNotes.map((note) => (
                        <li key={note.id} className="rounded-md border border-border bg-muted/20 p-2">
                          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">{note.note}</p>
                          <p className="mt-1 font-mono text-[9px] text-muted-foreground">
                            {note.integrity_status ? `${note.integrity_status} · ` : ""}{displayDate(note.inspection_date ?? note.created_at, lang)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-[10px] text-muted-foreground">{L("No inspection notes saved for this asset yet.", "Aucune note d'inspection enregistrée pour cet actif.")}</p>
                  )}
                </div>
              </section>

              <details className="rounded-lg border border-border p-3">
                <summary className="cursor-pointer text-[10px] font-semibold">{L("Complete feature properties", "Propriétés complètes de l'entité")}</summary>
                <dl className="mt-2 divide-y divide-border rounded-lg border border-border">
                  <div className="grid grid-cols-[minmax(6rem,0.8fr)_minmax(0,1.2fr)] gap-3 px-3 py-2 text-[10px]">
                    <dt className="break-words font-mono text-muted-foreground">asset_id</dt>
                    <dd className="break-words font-mono">{properties.asset_id}</dd>
                  </div>
                  <div className="grid grid-cols-[minmax(6rem,0.8fr)_minmax(0,1.2fr)] gap-3 px-3 py-2 text-[10px]">
                    <dt className="break-words font-mono text-muted-foreground">name</dt>
                    <dd className="break-words">{properties.name}</dd>
                  </div>
                  {auditProperties.map(([key, value]) => (
                    <div key={key} className="grid grid-cols-[minmax(6rem,0.8fr)_minmax(0,1.2fr)] gap-3 px-3 py-2 text-[10px]">
                      <dt className="break-words font-mono text-muted-foreground">{key}</dt>
                      <dd className="whitespace-pre-wrap break-words">{displayValue(value)}</dd>
                    </div>
                  ))}
                  <div className="grid grid-cols-[minmax(6rem,0.8fr)_minmax(0,1.2fr)] gap-3 px-3 py-2 text-[10px]">
                    <dt className="break-words font-mono text-muted-foreground">geometry</dt>
                    <dd className="break-words font-mono">{geometryType ?? "null"}</dd>
                  </div>
                </dl>
                {asset.geometry && (
                  <details className="mt-2 rounded-lg border border-border bg-muted/20 p-3">
                    <summary className="cursor-pointer text-xs font-medium">{L("Raw GeoJSON geometry", "Géométrie GeoJSON brute")}</summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[9px] leading-relaxed text-muted-foreground">
                      {JSON.stringify(asset.geometry, null, 2)}
                    </pre>
                  </details>
                )}
              </details>

              <p className="text-[9px] leading-relaxed text-muted-foreground">
                {L("Drawing references and candidate tags are preliminary. This panel does not approve location, dimensions, or engineering status.", "Les références et tags candidats sont préliminaires. Ce panneau ne valide ni la localisation, ni les dimensions, ni le statut d'ingénierie.")}
              </p>
            </div>
          </details>
        )}
      </SheetContent>
    </Sheet>
  );
}
