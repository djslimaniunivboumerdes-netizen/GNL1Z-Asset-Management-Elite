import { useEffect, useState } from "react";
import { AlertTriangle, Box, CheckCircle2, Database, MapPin, Ruler, Save, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useI18n } from "@/contexts/I18nContext";
import type { FacilityInspectionNote, FacilityAuditUpdate } from "@/lib/facilityAssetPersistence";
import type { FacilityAssetFeature, FacilityIntegrityStatus } from "@/lib/facilityGeoJson";

export type FacilityPersistenceState = "loading" | "connected" | "offline" | "error";

interface FacilityAssetDrawerProps {
  asset: FacilityAssetFeature | null;
  persistenceState: FacilityPersistenceState;
  inspectionNotes: FacilityInspectionNote[];
  inspectionNotesError: string;
  isSaving: boolean;
  isAddingNote: boolean;
  onSaveAudit: (update: FacilityAuditUpdate) => Promise<void>;
  onAddInspectionNote: (note: string, status: FacilityIntegrityStatus) => Promise<void>;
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

export function FacilityAssetDrawer({
  asset,
  persistenceState,
  inspectionNotes,
  inspectionNotesError,
  isSaving,
  isAddingNote,
  onSaveAudit,
  onAddInspectionNote,
  onClose,
}: FacilityAssetDrawerProps) {
  const { lang } = useI18n();
  const L = (en: string, fr: string) => lang === "fr" ? fr : en;
  const geometryType = asset?.geometry?.type ?? null;
  const properties = asset?.properties;
  const auditProperties = properties
    ? Object.entries(properties).filter(([key]) => key !== "name" && key !== "asset_id")
    : [];
  const [integrityStatus, setIntegrityStatus] = useState<FacilityIntegrityStatus>("unknown");
  const [integrityNotes, setIntegrityNotes] = useState("");
  const [metadataDraft, setMetadataDraft] = useState("{}");
  const [inspectionNoteDraft, setInspectionNoteDraft] = useState("");
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    setIntegrityStatus(properties?.integrity_status ?? "unknown");
    setIntegrityNotes(properties?.integrity_notes ?? "");
    setMetadataDraft(JSON.stringify(properties?.user_metadata ?? {}, null, 2));
    setActionError("");
  }, [asset?.properties.asset_id, properties?.integrity_status, properties?.integrity_notes, properties?.user_metadata]);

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

  const addNote = async (event: React.FormEvent<HTMLFormElement>) => {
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

  const persistenceMessage = persistenceState === "connected"
    ? L("Supabase connected · audit fields save to facility_assets; inspection notes are append-only.", "Supabase connecté · les champs d'audit sont enregistrés dans facility_assets ; les notes d'inspection sont ajoutées sans modification ultérieure.")
    : persistenceState === "loading"
      ? L("Checking Supabase. The local facility data remains available.", "Vérification de Supabase. Les données locales de l'usine restent disponibles.")
      : persistenceState === "error"
        ? L("Supabase is unavailable. Changes are kept in this browser session only.", "Supabase est indisponible. Les modifications restent uniquement dans cette session du navigateur.")
        : L("Offline mode · audit edits and GeoJSON uploads remain in this browser session only.", "Mode hors ligne · les modifications d'audit et les chargements GeoJSON restent uniquement dans cette session du navigateur.");

  return (
    <Sheet open={Boolean(asset)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        side="right"
        aria-label={L("Facility asset audit details", "Détails d'audit de l'actif")}
        className="w-[min(100vw,34rem)] max-w-none overflow-y-auto sm:max-w-[34rem]"
      >
        {asset && properties && (
          <>
            <SheetHeader className="pr-8 text-left">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">
                {L("Facility asset · audit context", "Actif de l'usine · contexte d'audit")}
              </p>
              <SheetTitle className="break-words text-xl">{properties.name}</SheetTitle>
              <SheetDescription className="font-mono text-xs">
                {properties.asset_id} · {properties.category}
              </SheetDescription>
            </SheetHeader>

            <div className="mt-5 space-y-3">
              {properties.height_source === "placeholder" ? (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3" role="status">
                  <p className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    {L("Visual-only height placeholder — not an engineering value", "Hauteur provisoire visuelle — pas une valeur d'ingénierie")}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {L("This extrusion is for visualization only. Confirm height from an approved drawing before any engineering, safety, or operational use.", "Cette extrusion est uniquement visuelle. Confirmez la hauteur sur un plan approuvé avant tout usage d'ingénierie, de sécurité ou d'exploitation.")}
                  </p>
                </div>
              ) : (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3" role="status">
                  <p className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    {L("Height marked drawing-verified", "Hauteur indiquée comme vérifiée sur plan")}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {L("Verify the cited revision and dimension on the controlled drawing before relying on it.", "Vérifiez la révision et la cote sur le plan contrôlé avant de vous y fier.")}
                  </p>
                </div>
              )}

              <div className={`rounded-lg border p-3 ${geometryType ? "border-cyan-500/30 bg-cyan-500/5" : "border-amber-500/30 bg-amber-500/5"}`}>
                <p className="flex items-center gap-2 text-xs font-semibold">
                  {geometryType ? <MapPin className="h-4 w-4 text-cyan-700 dark:text-cyan-300" /> : <XCircle className="h-4 w-4 text-amber-700 dark:text-amber-300" />}
                  {geometryType
                    ? `${L("Geometry present", "Géométrie présente")} · ${geometryType}`
                    : L("No asset geometry · digitization pending", "Aucune géométrie d'actif · numérisation en attente")}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  {geometryType
                    ? properties.geometry_source === "cad_affine_derived"
                      ? L("CAD-affine-derived geometry is not a field-surveyed GPS position; review the control residuals and source drawings.", "La géométrie issue d'une transformation affine CAO n'est pas une position GPS levée sur le terrain ; vérifiez les résidus de contrôle et les plans sources.")
                      : L("Geometry is not independently survey-verified unless the location status and source explicitly say so.", "La géométrie n'est pas vérifiée par levé indépendant, sauf indication explicite du statut et de la source de localisation.")
                    : L("No equipment coordinate or footprint has been inferred from the map reference point.", "Aucune coordonnée ni emprise d'équipement n'a été déduite du point de référence cartographique.")}
                </p>
              </div>

              <div className="rounded-lg border border-border bg-muted/25 p-3">
                <p className="mb-1 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Ruler className="h-3.5 w-3.5" /> {L("Height field", "Champ de hauteur")}
                </p>
                <p className="font-mono text-sm tabular-nums">{properties.height_m} m · {properties.height_source}</p>
              </div>

              {/^810-I-90[1-3]$/.test(properties.asset_id) || properties.asset_id === "070-D-204" || /^LIGHT-TOWER-0[1-4]$/.test(properties.asset_id) ? (
                <div className="rounded-lg border border-indigo-500/25 bg-indigo-500/5 p-3">
                  <p className="flex items-center gap-2 text-xs font-semibold text-indigo-800 dark:text-indigo-200">
                    <Box className="h-4 w-4" />{L("Procedural 3D landmark", "Repère 3D procédural")}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {L("A schematic Three.js model is placed only from this feature's supplied GeoJSON geometry. Model footprint scale is illustrative; placeholder heights remain visibly flagged.", "Un modèle Three.js schématique est placé uniquement à partir de la géométrie GeoJSON fournie pour cette entité. L'échelle de l'emprise est illustrative ; les hauteurs provisoires restent clairement signalées.")}
                  </p>
                </div>
              ) : null}

              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                <p className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                  <Box className="h-4 w-4 shrink-0" /> {L("Equipment register cross-check", "Vérification du registre des équipements")}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{properties.register_verification}</p>
                <p className="mt-2 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                  {L("DS-00-000-001 Rev 3 verification is pending; the referenced controlled list was not supplied.", "Vérification de DS-00-000-001 Rév. 3 en attente ; la liste contrôlée référencée n'a pas été fournie.")}
                </p>
              </div>
            </div>

            <section className="mt-6 rounded-lg border border-primary/20 bg-card p-3" aria-label={L("Integrity and inspection records", "État d'intégrité et inspections")}>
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

              <form className="mt-4 space-y-2 border-t border-border pt-3" onSubmit={addNote}>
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

            <div className="mt-6">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">{L("Complete feature properties", "Propriétés complètes de l'entité")}</h3>
              <dl className="mt-2 divide-y divide-border rounded-lg border border-border">
                <div className="grid grid-cols-[minmax(7rem,0.8fr)_minmax(0,1.2fr)] gap-3 px-3 py-2.5 text-xs">
                  <dt className="break-words font-mono text-muted-foreground">asset_id</dt>
                  <dd className="break-words font-mono text-foreground">{properties.asset_id}</dd>
                </div>
                <div className="grid grid-cols-[minmax(7rem,0.8fr)_minmax(0,1.2fr)] gap-3 px-3 py-2.5 text-xs">
                  <dt className="break-words font-mono text-muted-foreground">name</dt>
                  <dd className="break-words text-foreground">{properties.name}</dd>
                </div>
                {auditProperties.map(([key, value]) => (
                  <div key={key} className="grid grid-cols-[minmax(7rem,0.8fr)_minmax(0,1.2fr)] gap-3 px-3 py-2.5 text-xs">
                    <dt className="break-words font-mono text-muted-foreground">{key}</dt>
                    <dd className="whitespace-pre-wrap break-words text-foreground">{displayValue(value)}</dd>
                  </div>
                ))}
                <div className="grid grid-cols-[minmax(7rem,0.8fr)_minmax(0,1.2fr)] gap-3 px-3 py-2.5 text-xs">
                  <dt className="break-words font-mono text-muted-foreground">geometry</dt>
                  <dd className="break-words font-mono text-foreground">{geometryType ?? "null"}</dd>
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
            </div>

            <p className="mt-4 text-[10px] leading-relaxed text-muted-foreground">
              {L("Candidate drawing references and tags are preliminary. This panel presents the local GeoJSON properties; it does not approve the asset identity, location, dimensions, or engineering status.", "Les références aux plans et les tags candidats sont préliminaires. Ce panneau affiche les propriétés du GeoJSON local ; il ne valide pas l'identité, la localisation, les dimensions ni le statut d'ingénierie de l'actif.")}
            </p>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
