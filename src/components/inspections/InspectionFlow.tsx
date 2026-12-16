"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CloudOff,
  CloudUpload,
  ImagePlus,
  LoaderCircle,
  Phone,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import {
  INSPECTION_KIND_LABEL,
  MAX_OTHER_PHOTOS,
  PHOTO_ANGLES,
  POINT_STATES,
  POINT_STATE_LABEL,
  PRODUCT_KINDS,
  PRODUCT_KIND_LABEL,
  missingForCompletion,
  pointHint,
  pointsFor,
  type Checklist,
  type CompletionStep,
  type Missing,
  type PhotoKind,
  type PhotoState,
  type PointState,
  type Readings,
} from "@/lib/inspections/checklist";
import { quebecDateTime, stampPhoto } from "@/lib/inspections/client/stamp";
import type { FlowView, PhotoView } from "@/lib/inspections/view-types";
import type { AdminRole } from "@/lib/constants";
import { CompletedView } from "./CompletedView";
import { SignatureCanvas } from "./SignatureCanvas";
import { useUploadQueue, type LocalPhoto } from "./useUploadQueue";

type StepId = "verifications" | "photos" | "grille" | "releves" | "signature" | "terminer";
const STEP_LABEL: Record<StepId, string> = {
  verifications: "Vérifications",
  photos: "Photos",
  grille: "Grille",
  releves: "Relevés",
  signature: "Signature",
  terminer: "Terminer",
};

const fieldClass = "w-full rounded-md border border-border px-3 py-2.5 text-[15px] outline-none focus:border-navy";
const captionClass = "mb-1 block text-[11px] uppercase tracking-wide text-muted";

function randomSlot(): string {
  const part =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  return `x-${part.slice(0, 12).toLowerCase()}`;
}

function upsertPhoto(photos: PhotoView[], photo: PhotoView): PhotoView[] {
  const index = photos.findIndex((p) => p.id === photo.id || p.slot === photo.slot);
  if (index === -1) return [...photos, photo];
  const next = [...photos];
  next[index] = photo;
  return next;
}

const day = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("fr-CA", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)) : "—";
const numberText = (value: number | null | undefined) => (typeof value === "number" ? String(value).replace(".", ",") : "");

// ---- the page ----------------------------------------------------------------------------------------------------

export function InspectionFlow({ initial, role, simulated }: { initial: FlowView; role: AdminRole; simulated: boolean }) {
  const [view, setView] = useState(initial);
  const id = initial.inspection.id;

  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/inspections/${id}`, { cache: "no-store" });
      if (res.ok) setView((await res.json()) as FlowView);
    } catch {
      // Offline: the page keeps what it has.
    }
  }, [id]);

  const { inspection, reservation } = view;
  const kindLabel = INSPECTION_KIND_LABEL[inspection.kind];

  return (
    <div className="mx-auto max-w-xl pb-28">
      <Link href="/dashboard/inspections" className="mb-2 inline-flex items-center gap-1 text-[13px] text-muted hover:text-foreground">
        <ChevronLeft size={15} aria-hidden /> Inspections
      </Link>
      <h1 className="font-heading text-xl">
        {kindLabel} — {inspection.trailerName} ({inspection.trailerSize})
      </h1>
      <p className="mb-3 text-[13px] text-muted">
        {reservation.clientLabel} · Réf. {reservation.ref} · {inspection.kind === "handover" ? "départ" : "retour"} le{" "}
        {day(inspection.kind === "handover" ? reservation.pickupDay : reservation.returnDay)}
        {(inspection.kind === "handover" ? reservation.pickupTime : reservation.returnTime) &&
          ` à ${inspection.kind === "handover" ? reservation.pickupTime : reservation.returnTime}`}{" "}
        · {reservation.transport}
      </p>
      {simulated && (
        <p className="mb-3 rounded-md border border-warn-line bg-warn-soft px-3 py-2 text-[12px] text-warn-text">
          Essai : SharePoint simulé, les fichiers restent sur cet ordinateur.
        </p>
      )}
      {inspection.status === "completed" ? (
        <CompletedView view={view} role={role} reload={reload} />
      ) : (
        <DraftInspection view={view} setView={setView} role={role} reload={reload} />
      )}
    </div>
  );
}

// ---- an inspection being done ------------------------------------------------------------------------------------

type CaptureTarget = { kind: PhotoKind; slot: string; pointId: string | null; label: string; then?: () => void };

function DraftInspection({
  view,
  setView,
  role,
  reload,
}: {
  view: FlowView;
  setView: React.Dispatch<React.SetStateAction<FlowView>>;
  role: AdminRole;
  reload: () => Promise<void>;
}) {
  const { inspection, reservation, handover } = view;
  const kind = inspection.kind;
  const steps: StepId[] = kind === "handover" ? ["verifications", "photos", "grille", "releves", "signature", "terminer"] : ["photos", "grille", "releves", "signature", "terminer"];
  const points = pointsFor(inspection.trailerSize);
  const { confirm, dialog } = useConfirm();

  const [step, setStep] = useState<StepId>(steps[0]);
  const [visited, setVisited] = useState<Set<StepId>>(() => new Set([steps[0]]));
  const [angleIndex, setAngleIndex] = useState(0);
  const [checklist, setChecklist] = useState<Checklist>(inspection.checklist);
  const [readings, setReadings] = useState<Readings>(inspection.readings);
  const [notes, setNotes] = useState(inspection.notes ?? "");
  const [numbers, setNumbers] = useState({ temperatureC: numberText(inspection.readings.temperatureC), setpointC: numberText(inspection.readings.setpointC) });
  const [signerName, setSignerName] = useState(reservation.clientName);
  const [signature, setSignature] = useState<string | null>(null);
  const [reserves, setReserves] = useState("");
  const [absent, setAbsent] = useState(false);
  const [absentReason, setAbsentReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [preparing, setPreparing] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const topRef = useRef<HTMLDivElement | null>(null);

  // ---- photos --------------------------------------------------------------------------------------------------

  const onUploaded = useCallback(
    (photo: PhotoView) => setView((v) => ({ ...v, inspection: { ...v.inspection, photos: upsertPhoto(v.inspection.photos, photo) } })),
    [setView],
  );
  const onDropped = useCallback(
    (text: string) => {
      setMessage(text);
      void reload();
    },
    [reload],
  );
  const queue = useUploadQueue(inspection.id, onUploaded, onDropped);
  const serverBySlot = useMemo(() => new Map(inspection.photos.map((photo) => [photo.slot, photo])), [inspection.photos]);

  const shown = (slot: string): { url: string | null; local?: LocalPhoto; server?: PhotoView } => {
    const local = queue.local[slot];
    if (local) return { url: local.url, local };
    const server = serverBySlot.get(slot);
    return { url: server?.status === "uploaded" ? server.small : null, server };
  };

  const photoStates: PhotoState[] = useMemo(() => {
    const states = new Map<string, PhotoState>();
    for (const p of inspection.photos) states.set(p.slot, { kind: p.kind, slot: p.slot, pointId: p.pointId, status: p.status });
    for (const l of Object.values(queue.local)) states.set(l.slot, { kind: l.kind, slot: l.slot, pointId: l.pointId, status: "uploading" });
    return [...states.values()];
  }, [inspection.photos, queue.local]);

  const otherCount = photoStates.filter((p) => p.kind !== "angle").length;
  const waitingCount = Object.keys(queue.local).length;
  const failed = Object.values(queue.local).filter((p) => p.state === "failed");

  const fileInput = useRef<HTMLInputElement | null>(null);
  const target = useRef<CaptureTarget | null>(null);

  function capture(next: CaptureTarget) {
    if (next.kind !== "angle" && !serverBySlot.has(next.slot) && !queue.local[next.slot] && otherCount >= MAX_OTHER_PHOTOS) {
      setMessage(`${MAX_OTHER_PHOTOS} photos au plus en plus des 8 imposées`);
      return;
    }
    target.current = next;
    fileInput.current?.click();
  }

  async function onFile(file: File | undefined) {
    const wanted = target.current;
    target.current = null;
    if (fileInput.current) fileInput.current.value = "";
    if (!file || !wanted) return;
    setPreparing(wanted.slot);
    setMessage(null);
    try {
      const takenAt = new Date();
      let blob: Blob = file;
      try {
        blob = await stampPhoto(file, {
          left: `ICEBOX · ${inspection.trailerName} · ${INSPECTION_KIND_LABEL[kind]} · ${wanted.label}`,
          right: quebecDateTime(takenAt),
        });
      } catch (error) {
        // The photo goes as it is, without its banner, rather than not at all.
        console.error("Photo banner failed", error);
      }
      await queue.add({ kind: wanted.kind, slot: wanted.slot, pointId: wanted.pointId, blob, takenAt: takenAt.toISOString() });
      wanted.then?.();
    } finally {
      setPreparing(null);
    }
  }

  async function deletePhoto(slot: string) {
    if (!(await confirm("Retirer cette photo ?", { confirmLabel: "Retirer", danger: true }))) return;
    if (await queue.remove(slot)) {
      if (!serverBySlot.has(slot)) return;
    }
    const server = serverBySlot.get(slot);
    if (!server) return;
    try {
      const res = await fetch(`/api/admin/inspections/${inspection.id}/photos/${server.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error ?? "Photo non retirée");
        return;
      }
      setView((v) => ({ ...v, inspection: { ...v.inspection, photos: v.inspection.photos.filter((p) => p.id !== server.id) } }));
    } catch {
      setMessage("Pas de réseau : réessayez");
    }
  }

  // ---- saving the grid and readings as they are filled in ------------------------------------------------------

  const payload = useMemo(() => ({ checklist, readings, notes: notes.trim() || null }), [checklist, readings, notes]);
  const payloadRef = useRef(payload);
  const saveSeq = useRef(0);
  const dirty = useRef(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const firstPayload = useRef(true);

  const save = useCallback(async () => {
    const seq = ++saveSeq.current;
    dirty.current = false;
    setSaveState("saving");
    try {
      const res = await fetch(`/api/admin/inspections/${inspection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadRef.current),
      });
      if (seq !== saveSeq.current) return;
      if (res.status === 409) {
        await reload();
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setSaveState("error");
        setMessage(data.error ?? "Enregistrement refusé");
        return;
      }
      setSaveState("saved");
    } catch {
      if (seq === saveSeq.current) {
        dirty.current = true;
        setSaveState("error");
      }
    }
  }, [inspection.id, reload]);

  useEffect(() => {
    payloadRef.current = payload;
    if (firstPayload.current) {
      firstPayload.current = false;
      return;
    }
    dirty.current = true;
    setSaveState("saving");
    const timer = setTimeout(() => {
      inFlight.current = save();
    }, 700);
    return () => clearTimeout(timer);
  }, [payload, save]);

  useEffect(() => {
    const again = () => {
      if (dirty.current) inFlight.current = save();
    };
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [save]);

  async function flush() {
    if (dirty.current) await save();
    else await inFlight.current;
  }

  // ---- what is missing ------------------------------------------------------------------------------------------

  const missing: Missing[] = missingForCompletion({
    kind,
    trailerSize: inspection.trailerSize,
    checklist,
    readings,
    photos: photoStates,
    signerName: absent ? null : signerName,
    hasSignature: !absent && Boolean(signature),
    clientAbsentReason: absent ? absentReason : null,
  });
  const missingIn = (s: CompletionStep) => missing.filter((m) => m.step === s).length;
  const stepDone = (s: StepId) => s !== "verifications" && s !== "terminer" && visited.has(s) && missingIn(s) === 0;

  const depositOk =
    reservation.depositStatus === "authorized" && (!reservation.depositExpiresAt || new Date(reservation.depositExpiresAt) > new Date());
  const depositShort =
    depositOk && reservation.depositExpiresAt && reservation.returnDay && new Date(reservation.depositExpiresAt) < new Date(`${reservation.returnDay}T23:59:59`);

  // ---- end ------------------------------------------------------------------------------------------------------

  async function finish(extra: { waiveDeposit?: boolean; acknowledgeDepositExpiry?: boolean } = {}): Promise<void> {
    setMessage(null);
    setFinishing(true);
    try {
      await flush();
      const signed = !absent && Boolean(signature) && signerName.trim().length >= 2;
      const res = await fetch(`/api/admin/inspections/${inspection.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signerName: signed ? signerName.trim() : null,
          signatureImage: signed ? signature : null,
          clientReserves: signed ? reserves.trim() || null : null,
          clientAbsentReason: kind === "handover" && absent ? absentReason.trim() : null,
          ...extra,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        await reload();
        window.scrollTo({ top: 0 });
        return;
      }
      if (data.code === "deposit_expires_before_return") {
        setFinishing(false);
        if (await confirm(`${data.error}.\n\nTerminer la remise malgré tout ?`, { confirmLabel: "Terminer la remise" })) {
          await finish({ ...extra, acknowledgeDepositExpiry: true });
        }
        return;
      }
      if (data.code === "deposit_required" && role === "owner") {
        setFinishing(false);
        if (await confirm(`${data.error}.\n\nLe dépôt a-t-il été pris autrement (virement, comptant) ?`, { confirmLabel: "Oui, dépôt pris autrement" })) {
          await finish({ ...extra, waiveDeposit: true });
        }
        return;
      }
      if (data.code === "completed") {
        await reload();
        return;
      }
      setMessage(
        data.code === "incomplete" && Array.isArray(data.missing)
          ? `${data.error} : ${(data.missing as Missing[]).map((m) => m.message).join(" ; ")}`
          : (data.error ?? "L'inspection n'a pas pu se terminer"),
      );
    } catch {
      setMessage("Pas de réseau : rien n'est perdu, réessayez quand le réseau revient");
    } finally {
      setFinishing(false);
    }
  }

  // ---- layout ---------------------------------------------------------------------------------------------------

  const index = steps.indexOf(step);
  const go = (next: StepId) => {
    setStep(next);
    setVisited((seen) => (seen.has(next) ? seen : new Set(seen).add(next)));
    topRef.current?.scrollIntoView({ block: "start" });
  };

  const setPoint = (pointId: string, state: PointState) =>
    setChecklist((current) => ({ ...current, [pointId]: { state, ...(state === "issue" && current[pointId]?.note ? { note: current[pointId]!.note } : {}) } }));
  const setNote = (pointId: string, note: string) =>
    setChecklist((current) => ({ ...current, [pointId]: { state: current[pointId]?.state ?? "issue", note } }));

  function setNumber(field: "temperatureC" | "setpointC", text: string) {
    setNumbers((current) => ({ ...current, [field]: text }));
    const value = Number.parseFloat(text.replace(",", "."));
    setReadings((current) => ({ ...current, [field]: text.trim() === "" || !Number.isFinite(value) || Math.abs(value) > 60 ? null : value }));
  }

  const photoBadge = (s: ReturnType<typeof shown>) => {
    if (s.local) {
      if (s.local.state === "failed")
        return (
          <span className="inline-flex items-center gap-1 text-warn-text">
            <CloudOff size={13} aria-hidden /> Pas encore envoyée
          </span>
        );
      return (
        <span className="inline-flex items-center gap-1 text-muted">
          <CloudUpload size={13} aria-hidden /> {s.local.state === "sending" ? `Envoi… ${Math.round(s.local.progress * 100)} %` : "En attente d'envoi"}
        </span>
      );
    }
    if (s.server?.status === "uploaded")
      return (
        <span className="inline-flex items-center gap-1 text-navy">
          <Check size={13} aria-hidden /> Dans SharePoint
        </span>
      );
    return null;
  };

  const otherPhotos = (filter: (p: PhotoState) => boolean) => photoStates.filter((p) => p.kind !== "angle" && filter(p));

  // Close-ups, the proof of insurance and free photos, each with its state and a button to remove it.
  const photoTiles = (list: PhotoState[]) => {
    if (list.length === 0) return null;
    return (
      <ul className="mt-2 grid grid-cols-3 gap-2">
        {list.map((p) => {
          const s = shown(p.slot);
          return (
            <li key={p.slot} className="relative">
              <div className="aspect-square overflow-hidden rounded-md bg-subtle">
                {s.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={s.url} alt="Photo" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-muted">
                    <LoaderCircle size={16} className="animate-spin" aria-label="En cours" />
                  </div>
                )}
              </div>
              <div className="mt-0.5 text-[11px]">{photoBadge(s)}</div>
              <button
                type="button"
                aria-label="Retirer la photo"
                disabled={queue.isSending(p.slot)}
                onClick={() => void deletePhoto(p.slot)}
                className="absolute right-1 top-1 rounded-full bg-white/90 p-1.5 text-red-600 shadow disabled:opacity-40"
              >
                <Trash2 size={14} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    );
  };

  const angle = PHOTO_ANGLES[angleIndex];
  const current = shown(angle.id);
  const handoverAngle = handover?.photos.find((p) => p.kind === "angle" && p.slot === angle.id) ?? null;
  const nextMissingAngle = (from: number) => {
    for (let i = 1; i <= PHOTO_ANGLES.length; i++) {
      const candidate = (from + i) % PHOTO_ANGLES.length;
      const s = shown(PHOTO_ANGLES[candidate].id);
      if (!s.url) return candidate;
    }
    return from;
  };
  const anglesTaken = PHOTO_ANGLES.filter((a) => shown(a.id).url).length;
  const insurance = photoStates.find((p) => p.kind === "insurance");

  return (
    <div ref={topRef} className="scroll-mt-4">
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => void onFile(e.target.files?.[0])}
      />

      <nav aria-label="Étapes" className="-mx-1 mb-3 flex gap-1 overflow-x-auto px-1 pb-1">
        {steps.map((s, i) => (
          <button
            key={s}
            type="button"
            aria-current={s === step ? "step" : undefined}
            onClick={() => go(s)}
            className={`flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-[12px] font-medium ${
              s === step ? "border-navy bg-navy text-white" : "border-border-light bg-white text-foreground"
            }`}
          >
            {stepDone(s) ? <Check size={13} aria-label="fait" /> : <span aria-hidden>{i + 1}.</span>}
            {STEP_LABEL[s]}
          </button>
        ))}
      </nav>

      {(!queue.online || failed.length > 0) && (
        <div role="status" className="mb-3 flex items-center gap-2 rounded-md border border-warn-line bg-warn-soft px-3 py-2 text-[12px] text-warn-text">
          <CloudOff size={15} aria-hidden />
          <span className="flex-1">
            {!queue.online
              ? "Hors ligne : les photos sont gardées sur le téléphone et partiront au retour du réseau."
              : `${failed.length} photo${failed.length > 1 ? "s" : ""} pas encore envoyée${failed.length > 1 ? "s" : ""} : nouvel essai automatique. ${failed[0]?.error ?? ""}`}
          </span>
          {queue.online && (
            <button type="button" onClick={queue.retryNow} className="inline-flex items-center gap-1 font-medium underline">
              <RefreshCw size={13} aria-hidden /> Réessayer
            </button>
          )}
        </div>
      )}

      {step === "verifications" && (
        <section className="space-y-3 text-[14px]">
          <h2 className="font-heading text-lg">Avant la remise</h2>
          <ul className="space-y-2">
            <li className="flex gap-2">
              {reservation.contractSigned ? (
                <CircleCheck size={18} className="shrink-0 text-navy" aria-label="OK" />
              ) : (
                <TriangleAlert size={18} className="shrink-0 text-warn-text" aria-label="Attention" />
              )}
              <span>
                {reservation.contractSigned
                  ? "Contrat signé."
                  : "Contrat pas encore signé : la remise peut se faire, le contrat non signé sera classé avec la location."}
              </span>
            </li>
            <li className="flex gap-2">
              {depositOk ? (
                <CircleCheck size={18} className="shrink-0 text-navy" aria-label="OK" />
              ) : (
                <TriangleAlert size={18} className="shrink-0 text-red-600" aria-label="Bloquant" />
              )}
              <span>
                {depositOk
                  ? `Retenue du dépôt active (${(reservation.depositAmount / 100).toFixed(2)} $)${
                      reservation.depositExpiresAt ? `, jusqu'au ${quebecDateTime(new Date(reservation.depositExpiresAt))}` : ""
                    }.`
                  : role === "owner"
                    ? "Aucune retenue active : placez-la depuis la fiche de la réservation, ou confirmez à la fin que le dépôt a été pris autrement."
                    : "Aucune retenue active : placez-la depuis la fiche de la réservation (tableau de bord) avant de terminer la remise."}
                {depositShort && " Elle expire avant le retour : un renouvellement sera nécessaire."}
              </span>
            </li>
          </ul>
          <div className="rounded-lg border border-border-light bg-white p-3 text-[13px]">
            <div className="font-medium">{reservation.clientName}</div>
            <div className="text-muted">{reservation.clientEmail}</div>
            <a href={`tel:${reservation.clientPhone}`} className="mt-1 inline-flex items-center gap-1 text-navy underline">
              <Phone size={13} aria-hidden /> {reservation.clientPhone}
            </a>
            <div className="mt-1 text-muted">
              Du {day(reservation.pickupDay)} au {day(reservation.returnDay)} · {reservation.transport}
            </div>
          </div>
        </section>
      )}

      {step === "photos" && (
        <section aria-labelledby="photo-title">
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <h2 id="photo-title" className="font-heading text-lg">
              {angle.number}. {angle.label}
            </h2>
            <span className="text-[12px] text-muted">{anglesTaken} / 8 prises</span>
          </div>
          <p className="mb-2 text-[13px] text-muted">{angle.hint}</p>

          {kind === "return" && handoverAngle?.small ? (
            // At the return, the handover photo of the same view stays beside it: frame the same way, then compare.
            <div className="grid grid-cols-2 gap-2">
              <figure className="m-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={handoverAngle.small} alt={`${angle.label} à la remise`} className="aspect-[3/4] w-full rounded-lg bg-subtle object-contain" />
                <figcaption className="text-[11px] text-muted">{current.url ? "Remise" : "À la remise : cadrez pareil"}</figcaption>
              </figure>
              {current.url ? (
                <figure className="m-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={current.url} alt={`${angle.label} au retour`} className="aspect-[3/4] w-full rounded-lg bg-subtle object-contain" />
                  <figcaption className="text-[11px] text-muted">Retour</figcaption>
                </figure>
              ) : (
                <button
                  type="button"
                  onClick={() => capture({ kind: "angle", slot: angle.id, pointId: null, label: `${angle.number}. ${angle.label}`, then: () => setAngleIndex(nextMissingAngle(angleIndex)) })}
                  disabled={preparing !== null}
                  className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-2 rounded-lg border border-border-light bg-subtle text-navy"
                >
                  {preparing === angle.id ? <LoaderCircle size={30} className="animate-spin" aria-hidden /> : <Camera size={30} aria-hidden />}
                  <span className="text-[14px] font-medium">{preparing === angle.id ? "Préparation…" : "Prendre la photo"}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="relative aspect-[4/3] overflow-hidden rounded-lg border border-border-light bg-subtle">
              {current.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={current.local ? current.url : (current.server?.large ?? current.url)} alt={angle.label} className="h-full w-full object-contain" />
              ) : (
                <button
                  type="button"
                  onClick={() => capture({ kind: "angle", slot: angle.id, pointId: null, label: `${angle.number}. ${angle.label}`, then: () => setAngleIndex(nextMissingAngle(angleIndex)) })}
                  disabled={preparing !== null}
                  className="flex h-full w-full flex-col items-center justify-center gap-2 text-navy"
                >
                  {preparing === angle.id ? <LoaderCircle size={34} className="animate-spin" aria-hidden /> : <Camera size={34} aria-hidden />}
                  <span className="text-[15px] font-medium">{preparing === angle.id ? "Préparation…" : "Prendre la photo"}</span>
                </button>
              )}
            </div>
          )}
          <div className="mt-1.5 flex min-h-5 items-center justify-between text-[12px]">
            {photoBadge(current)}
            {current.url && (
              <button
                type="button"
                onClick={() => capture({ kind: "angle", slot: angle.id, pointId: null, label: `${angle.number}. ${angle.label}` })}
                className="inline-flex items-center gap-1 font-medium text-navy underline"
              >
                <Camera size={13} aria-hidden /> Reprendre la photo
              </button>
            )}
          </div>

          <ol className="mt-3 grid grid-cols-4 gap-1.5">
            {PHOTO_ANGLES.map((a, i) => {
              const s = shown(a.id);
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => setAngleIndex(i)}
                    aria-label={`${a.number}. ${a.label}${s.url ? " (prise)" : ""}`}
                    aria-current={i === angleIndex ? "true" : undefined}
                    className={`relative block aspect-square w-full overflow-hidden rounded-md border-2 bg-subtle ${i === angleIndex ? "border-navy" : "border-transparent"}`}
                  >
                    {s.url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={s.url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full items-center justify-center text-[13px] font-medium text-muted">{a.number}</span>
                    )}
                    {s.local && (
                      <span className="absolute bottom-0.5 right-0.5 rounded-full bg-white/90 p-0.5">
                        {s.local.state === "failed" ? <CloudOff size={11} className="text-warn-text" aria-hidden /> : <CloudUpload size={11} className="text-muted" aria-hidden />}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {step === "grille" && (
        <section aria-labelledby="grid-title" className="space-y-2.5">
          <h2 id="grid-title" className="font-heading text-lg">
            Grille de vérification
          </h2>
          {points.map((point) => {
            const entry = checklist[point.id];
            const before = handover?.checklist[point.id];
            const closeUps = otherPhotos((p) => p.kind === "issue" && p.pointId === point.id);
            const fresh = kind === "return" && entry?.state === "issue" && before?.state !== "issue";
            return (
              <div key={point.id} className={`rounded-lg border bg-white p-3 ${fresh ? "border-red-300" : "border-border-light"}`}>
                <div className="text-[14px] font-medium">
                  {point.number}. {point.label}
                </div>
                <p className="text-[12px] text-muted">{pointHint(point, inspection.trailerSize)}</p>
                {kind === "return" && (
                  <p className="mt-0.5 text-[12px]">
                    À la remise : {before ? POINT_STATE_LABEL[before.state] : "—"}
                    {before?.note ? ` — ${before.note}` : ""}
                  </p>
                )}
                <div role="radiogroup" aria-label={point.label} className="mt-2 grid grid-cols-3 gap-1.5">
                  {POINT_STATES.map((state) => {
                    const on = entry?.state === state;
                    const tone = state === "issue" ? "border-red-600 bg-red-600 text-white" : "border-navy bg-navy text-white";
                    return (
                      <button
                        key={state}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setPoint(point.id, state)}
                        className={`rounded-md border py-2.5 text-[14px] font-medium ${on ? tone : "border-border bg-white text-foreground"}`}
                      >
                        {POINT_STATE_LABEL[state]}
                      </button>
                    );
                  })}
                </div>
                {entry?.state === "issue" && (
                  <div className="mt-2">
                    {fresh && <p className="mb-1 text-[12px] font-semibold text-red-700">Nouveau dommage : absent à la remise</p>}
                    <label className="block">
                      <span className={captionClass}>Le problème (où, quelle taille)</span>
                      <textarea value={entry.note ?? ""} onChange={(e) => setNote(point.id, e.target.value)} rows={2} className={fieldClass} />
                    </label>
                  </div>
                )}
                {(entry?.state === "issue" || closeUps.length > 0) && (
                  <>
                    {photoTiles(closeUps)}
                    {entry?.state === "issue" && (
                      <Button
                        type="button"
                        size="sm"
                        className="mt-2"
                        disabled={preparing !== null}
                        onClick={() => capture({ kind: "issue", slot: randomSlot(), pointId: point.id, label: `Problème · ${point.label}` })}
                      >
                        <Camera size={14} aria-hidden /> Photo de près
                      </Button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </section>
      )}

      {step === "releves" && (
        <section aria-labelledby="readings-title" className="space-y-3">
          <h2 id="readings-title" className="font-heading text-lg">
            {kind === "handover" ? "Relevés et remise au client" : "Relevés au retour"}
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className={captionClass}>Température affichée (°C)</span>
              <input inputMode="decimal" value={numbers.temperatureC} onChange={(e) => setNumber("temperatureC", e.target.value)} className={fieldClass} />
            </label>
            {kind === "handover" && (
              <label className="block">
                <span className={captionClass}>Consigne (°C)</span>
                <input inputMode="decimal" value={numbers.setpointC} onChange={(e) => setNumber("setpointC", e.target.value)} className={fieldClass} />
              </label>
            )}
          </div>
          {kind === "handover" && (
            <>
              <div role="group" aria-labelledby="products-kind">
                <span id="products-kind" className={captionClass}>
                  Produits
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {PRODUCT_KINDS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={readings.productsKind === value}
                      onClick={() => setReadings((r) => ({ ...r, productsKind: value }))}
                      className={`rounded-md border py-2.5 text-[14px] font-medium ${readings.productsKind === value ? "border-navy bg-navy text-white" : "border-border bg-white"}`}
                    >
                      {PRODUCT_KIND_LABEL[value]}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                <span className={captionClass}>Produits transportés (facultatif)</span>
                <input value={readings.products ?? ""} onChange={(e) => setReadings((r) => ({ ...r, products: e.target.value }))} className={fieldClass} />
              </label>
              <div role="group" aria-labelledby="instructions">
                <span id="instructions" className={captionClass}>
                  Consignes d&apos;utilisation remises au client
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {[true, false].map((value) => (
                    <button
                      key={String(value)}
                      type="button"
                      aria-pressed={readings.instructionsGiven === value}
                      onClick={() => setReadings((r) => ({ ...r, instructionsGiven: value }))}
                      className={`rounded-md border py-2.5 text-[14px] font-medium ${readings.instructionsGiven === value ? "border-navy bg-navy text-white" : "border-border bg-white"}`}
                    >
                      {value ? "Oui" : "Non"}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                <span className={captionClass}>Accessoires remis (facultatif)</span>
                <input value={readings.accessories ?? ""} onChange={(e) => setReadings((r) => ({ ...r, accessories: e.target.value }))} className={fieldClass} />
              </label>
              <div>
                <span className={captionClass}>Preuve d&apos;assurance du locataire</span>
                {insurance ? (
                  photoTiles([insurance])
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={preparing !== null}
                    onClick={() => capture({ kind: "insurance", slot: "assurance", pointId: null, label: "Preuve d'assurance" })}
                  >
                    <Camera size={14} aria-hidden /> Photographier la preuve d&apos;assurance
                  </Button>
                )}
              </div>
            </>
          )}
          <div>
            <span className={captionClass}>Autres photos (facultatives)</span>
            {photoTiles(otherPhotos((p) => p.kind === "extra"))}
            <Button
              type="button"
              size="sm"
              className="mt-2"
              disabled={preparing !== null}
              onClick={() => capture({ kind: "extra", slot: randomSlot(), pointId: null, label: "Photo libre" })}
            >
              <ImagePlus size={14} aria-hidden /> Ajouter une photo
            </Button>
          </div>
          <label className="block">
            <span className={captionClass}>Notes (facultatives)</span>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className={fieldClass} />
          </label>
        </section>
      )}

      {step === "signature" && (
        <section aria-labelledby="signature-title" className="space-y-3">
          <h2 id="signature-title" className="font-heading text-lg">
            {kind === "handover" ? "Signature du client" : "Signature du client (facultative)"}
          </h2>
          {kind === "handover" && (
            <label className="flex items-center gap-2 text-[14px]">
              <input type="checkbox" checked={absent} onChange={(e) => setAbsent(e.target.checked)} className="h-5 w-5" />
              Client absent (livraison sans personne sur place, etc.)
            </label>
          )}
          {absent ? (
            <label className="block">
              <span className={captionClass}>Pourquoi le client ne signe pas</span>
              <textarea value={absentReason} onChange={(e) => setAbsentReason(e.target.value)} rows={2} className={fieldClass} />
            </label>
          ) : (
            <>
              <p className="text-[13px] text-muted">
                {kind === "handover"
                  ? "En signant, le client confirme l'état de la remorque décrit dans ce rapport et peut y inscrire ses réserves (article 11 du contrat)."
                  : "Le client peut signer le constat du retour s'il est présent."}
              </p>
              <label className="block">
                <span className={captionClass}>Nom du signataire</span>
                <input value={signerName} onChange={(e) => setSignerName(e.target.value)} autoComplete="off" className={fieldClass} />
              </label>
              <SignatureCanvas label="Signature du client" onChange={setSignature} />
              <label className="block">
                <span className={captionClass}>Réserves du client (facultatives)</span>
                <textarea value={reserves} onChange={(e) => setReserves(e.target.value)} rows={2} className={fieldClass} />
              </label>
            </>
          )}
        </section>
      )}

      {step === "terminer" && (
        <section aria-labelledby="finish-title" className="space-y-3 text-[14px]">
          <h2 id="finish-title" className="font-heading text-lg">
            {kind === "handover" ? "Terminer la remise" : "Terminer le retour"}
          </h2>
          {missing.length > 0 ? (
            <div className="rounded-lg border border-warn-line bg-warn-soft p-3">
              <div className="mb-1 font-medium text-warn-text">À compléter avant de terminer</div>
              <ul className="space-y-1">
                {missing.map((m) => (
                  <li key={m.message}>
                    <button type="button" onClick={() => go(m.step)} className="text-left text-[13px] underline">
                      {m.message}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-navy">
              <CircleCheck size={18} aria-hidden /> Tout est rempli.
            </p>
          )}
          <p className="text-[13px] text-muted">
            {kind === "handover"
              ? "À la fin, la location commence (« en cours ») ; le rapport, la signature et le contrat sont classés dans SharePoint."
              : "À la fin, le rapport est classé dans SharePoint. S'il y a un nouveau dommage, la retenue reste en place et le propriétaire décide ; sinon le retour peut être accepté."}
          </p>
          {kind === "handover" && !depositOk && (
            <p className="text-[13px] text-red-600">Aucune retenue du dépôt active : la remise ne pourra pas se terminer sans elle.</p>
          )}
          <Button type="button" variant="cta" className="w-full justify-center py-3 text-[15px]" disabled={missing.length > 0 || finishing} onClick={() => void finish()}>
            {finishing ? (
              <>
                <LoaderCircle size={16} className="animate-spin" aria-hidden /> Classement dans SharePoint…
              </>
            ) : kind === "handover" ? (
              "Terminer la remise"
            ) : (
              "Terminer le retour"
            )}
          </Button>
          {waitingCount > 0 && (
            <p className="text-[12px] text-muted">
              {waitingCount} photo{waitingCount > 1 ? "s" : ""} en cours d&apos;envoi vers SharePoint.
            </p>
          )}
        </section>
      )}

      {message && (
        <p role="alert" className="mt-3 text-[13px] text-red-600">
          {message}
        </p>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border-light bg-white/95 px-4 py-2.5 backdrop-blur">
        <div className="mx-auto flex max-w-xl items-center gap-2">
          <Button type="button" disabled={index === 0} onClick={() => go(steps[index - 1])} aria-label="Étape précédente">
            <ChevronLeft size={16} aria-hidden />
          </Button>
          <span className="flex-1 text-center text-[11px] text-muted" role="status">
            {saveState === "saving" ? "Enregistrement…" : saveState === "error" ? "Non enregistré : nouvel essai au retour du réseau" : "Enregistré"}
          </span>
          {step === "photos" && angleIndex < PHOTO_ANGLES.length - 1 ? (
            <Button type="button" variant="cta" onClick={() => setAngleIndex(angleIndex + 1)}>
              Photo suivante <ChevronRight size={16} aria-hidden />
            </Button>
          ) : index < steps.length - 1 ? (
            <Button type="button" variant="cta" onClick={() => go(steps[index + 1])}>
              {STEP_LABEL[steps[index + 1]]} <ChevronRight size={16} aria-hidden />
            </Button>
          ) : null}
        </div>
      </div>
      {dialog}
    </div>
  );
}
