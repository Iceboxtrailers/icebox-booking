"use client";

import { useState } from "react";
import { CircleCheck, ExternalLink, FileText, RefreshCw, TriangleAlert } from "lucide-react";
import { Button, buttonClassName } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { INSPECTION_KIND_LABEL, POINT_STATE_LABEL, compareChecklists, degreesText, pointsFor } from "@/lib/inspections/checklist";
import { quebecDateTime } from "@/lib/inspections/client/stamp";
import type { FlowView } from "@/lib/inspections/view-types";
import type { AdminRole } from "@/lib/constants";
import { Comparison } from "./Comparison";

const dollars = (cents: number) => `${(cents / 100).toFixed(2)} $`;
const when = (iso: string | null) => (iso ? quebecDateTime(new Date(iso)) : "—");

async function post(url: string, body?: unknown) {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { res, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  } catch {
    return { res: new Response(null, { status: 0 }), data: { error: "Pas de réseau : réessayez" } as Record<string, unknown> };
  }
}

// An inspection once ended: what was filed, and for a return, the comparison and the decision on the deposit.
export function CompletedView({ view, role, reload }: { view: FlowView; role: AdminRole; reload: () => Promise<void> }) {
  const { inspection, reservation, decision, handover } = view;
  const isOwner = role === "owner";
  const { confirm, dialog } = useConfirm();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [claimAmount, setClaimAmount] = useState("");
  const [claimDetails, setClaimDetails] = useState("");

  async function act(work: () => Promise<{ res: Response; data: Record<string, unknown> }>, done?: string) {
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      const { res, data } = await work();
      if (!res.ok) {
        setError(String(data.error ?? data.filingError ?? "Action refusée"));
        return { res, data };
      }
      if (done) setNotice(done);
      await reload();
      return { res, data };
    } finally {
      setPending(false);
    }
  }

  // "La remise est terminée", "le retour est terminé".
  const e = inspection.kind === "handover" ? "e" : "";
  const base = `/api/admin/reservations/${reservation.id}`;
  const fileAgain = () => act(() => post(`/api/admin/inspections/${inspection.id}/file`), `Classé${e} dans SharePoint.`);

  async function acceptReturn(withDamage: boolean) {
    if (
      withDamage &&
      !(await confirm("Accepter le retour malgré le nouveau dommage ?\n\nLa retenue du dépôt sera libérée et le client recevra le résultat.", {
        confirmLabel: "Accepter le retour",
      }))
    ) {
      return;
    }
    await act(() => post(`${base}/inspection/accept`, {}), "Retour accepté.");
  }

  async function sendClaim() {
    const amountCents = Math.round(parseFloat(claimAmount.replace(",", ".")) * 100);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      setError("Montant invalide");
      return;
    }
    if (
      !(await confirm(`Envoyer au client le décompte de ${dollars(amountCents)}, avec le rapport et ses photos ?\n\nIl aura 2 jours ouvrables pour présenter ses observations.`, {
        confirmLabel: "Envoyer le décompte",
      }))
    ) {
      return;
    }
    await act(() => post(`/api/admin/inspections/${inspection.id}/claim`, { amountCents, details: claimDetails }), "Décompte envoyé au client.");
  }

  async function capture(acknowledgeObservationDelay = false): Promise<void> {
    const amountCents = inspection.claim?.amountCents;
    const { res, data } = await act(
      () => post(`${base}/deposit/capture`, { amountCents, ...(acknowledgeObservationDelay ? { acknowledgeObservationDelay } : {}) }),
      "Montant prélevé.",
    );
    if (res.status === 409 && (data.code === "claim_not_sent" || data.code === "observation_period")) {
      setError(null);
      if (await confirm(`${String(data.error)}.\n\nPrélever quand même ?`, { confirmLabel: "Prélever quand même", danger: true })) {
        await capture(true);
      }
    }
  }

  const issues = pointsFor(inspection.trailerSize).filter((point) => inspection.checklist[point.id]?.state === "issue");
  const fresh =
    inspection.kind === "return"
      ? compareChecklists(handover?.checklist ?? null, inspection.checklist, inspection.trailerSize).filter((row) => row.change === "new_damage")
      : [];
  const closed = reservation.status === "completed" || decision?.status === "accepted";
  const label = INSPECTION_KIND_LABEL[inspection.kind];

  return (
    <div className="space-y-4">
      <Card className="p-4 text-[13px]">
        <div className="mb-1 flex items-center gap-2 text-[15px] font-medium text-navy">
          <CircleCheck size={18} aria-hidden /> {label} terminé{e}
        </div>
        <p className="text-muted">
          Le {when(inspection.completedAt)}, par {inspection.completedBy ?? "—"}.{" "}
          {inspection.signerName
            ? `Signé${e} par ${inspection.signerName}.`
            : inspection.clientAbsentReason
              ? `Client absent : ${inspection.clientAbsentReason}.`
              : `Non signé${e} par le client.`}
        </p>
        {inspection.clientReserves && <p className="mt-1">Réserves du client : {inspection.clientReserves}</p>}

        {inspection.filingStatus === "filed" ? (
          <p className="mt-2 text-muted">
            Classé{e} dans SharePoint
            {inspection.contractCopy === "signed" ? ", avec le contrat signé" : inspection.contractCopy === "unsigned" ? ", avec le contrat (non signé)" : ""}.
          </p>
        ) : (
          <div role="alert" className="mt-2 rounded-md border border-warn-line bg-warn-soft p-2 text-warn-text">
            <div className="flex items-center gap-1.5 font-medium">
              <TriangleAlert size={15} aria-hidden /> Pas encore classé{e} dans SharePoint
            </div>
            {inspection.filingError && <div className="text-[12px]">{inspection.filingError}</div>}
            <Button type="button" size="sm" className="mt-2" disabled={pending} onClick={() => void fileAgain()}>
              <RefreshCw size={14} aria-hidden /> Réessayer le classement
            </Button>
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          {inspection.hasReport && (
            <a href={`/api/admin/inspections/${inspection.id}/report`} target="_blank" rel="noreferrer" className={buttonClassName("default", "sm")}>
              <FileText size={14} aria-hidden /> Rapport (PDF)
            </a>
          )}
          {inspection.reportWebUrl && (
            <a href={inspection.reportWebUrl} target="_blank" rel="noreferrer" className={buttonClassName("default", "sm")}>
              <ExternalLink size={14} aria-hidden /> Ouvrir dans SharePoint
            </a>
          )}
        </div>
      </Card>

      {inspection.kind === "handover" && (
        <Card className="p-4 text-[13px]">
          <h2 className="mb-1 font-medium">État au départ</h2>
          {issues.length === 0 ? (
            <p className="text-muted">Aucun dommage noté à la remise.</p>
          ) : (
            <ul className="list-disc pl-5">
              {issues.map((point) => (
                <li key={point.id}>
                  {point.label} : {inspection.checklist[point.id]?.note}
                </li>
              ))}
            </ul>
          )}
          <ul className="mt-3 grid grid-cols-4 gap-1.5">
            {inspection.photos
              .filter((photo) => photo.small)
              .map((photo) => (
                <li key={photo.id}>
                  <a href={photo.large ?? undefined} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photo.small!} alt={photo.fileName} loading="lazy" className="aspect-square w-full rounded object-cover" />
                  </a>
                </li>
              ))}
          </ul>
        </Card>
      )}

      {inspection.kind === "return" && (
        <Card className="p-4 text-[13px]">
          <h2 className="mb-1 font-medium">Dépôt de sécurité</h2>
          {closed ? (
            <p className="text-muted">
              {reservation.depositStatus === "captured" && inspection.claim
                ? `Location close : ${dollars(inspection.claim.amountCents)} prélevés sur le dépôt selon le décompte envoyé au client le ${when(inspection.claim.sentAt)} ; le reste de la retenue est libéré.`
                : `Retour accepté${reservation.depositStatus === "released" ? ", retenue libérée" : ""}.${
                    inspection.clientNotifiedAt ? ` Résultat envoyé au client le ${when(inspection.clientNotifiedAt)}.` : ""
                  }`}
            </p>
          ) : (
            <>
              {decision?.deadline && (
                <p className="mb-2 text-muted">Résultat à communiquer au client d&apos;ici le {when(decision.deadline)} (article 7 du contrat).</p>
              )}
              {fresh.length === 0 ? (
                <p className="mb-2">Aucun nouveau dommage par rapport à la remise.</p>
              ) : (
                <div className="mb-2 rounded-md border border-red-200 bg-red-50 p-2 text-red-800">
                  <div className="font-medium">Nouveau dommage</div>
                  <ul className="list-disc pl-5">
                    {fresh.map((row) => (
                      <li key={row.point.id}>
                        {row.point.label}
                        {row.return?.note ? ` : ${row.return.note}` : ""}
                      </li>
                    ))}
                  </ul>
                  {!isOwner && <p className="mt-1">La retenue reste en place : le propriétaire décide.</p>}
                </div>
              )}

              {reservation.status === "in_progress" && (fresh.length === 0 || isOwner) && reservation.depositStatus !== "captured" && (
                <Button type="button" variant="cta" size="sm" disabled={pending} onClick={() => void acceptReturn(fresh.length > 0)}>
                  Retour accepté (libère la retenue)
                </Button>
              )}

              {isOwner && fresh.length > 0 && reservation.depositStatus === "authorized" && !inspection.claim && (
                <div className="mt-3 border-t border-border-light pt-3">
                  <h3 className="mb-1 font-medium">Réclamer un montant</h3>
                  <p className="mb-2 text-[12px] text-muted">
                    Le client reçoit le décompte avec le rapport et ses photos, et a 2 jours ouvrables pour présenter ses observations
                    avant le prélèvement (au plus {dollars(reservation.depositAmount)}).
                  </p>
                  <label className="mb-2 block">
                    <span className="mb-1 block text-[11px] uppercase tracking-wide text-muted">Montant ($)</span>
                    <input
                      inputMode="decimal"
                      value={claimAmount}
                      onChange={(e) => setClaimAmount(e.target.value)}
                      className="w-40 rounded-md border border-border px-3 py-2 text-[14px] outline-none focus:border-navy"
                    />
                  </label>
                  <label className="mb-2 block">
                    <span className="mb-1 block text-[11px] uppercase tracking-wide text-muted">Décompte (pièces, main-d&apos;œuvre, nettoyage…)</span>
                    <textarea
                      value={claimDetails}
                      onChange={(e) => setClaimDetails(e.target.value)}
                      rows={3}
                      className="w-full rounded-md border border-border px-3 py-2 text-[14px] outline-none focus:border-navy"
                    />
                  </label>
                  <Button type="button" size="sm" disabled={pending || !claimAmount || claimDetails.trim().length < 5} onClick={() => void sendClaim()}>
                    Envoyer le décompte au client
                  </Button>
                </div>
              )}

              {inspection.claim && (
                <div className="mt-3 border-t border-border-light pt-3">
                  <p>
                    Décompte de <strong>{dollars(inspection.claim.amountCents)}</strong> envoyé le {when(inspection.claim.sentAt)}
                    {inspection.claim.observationsUntil && <> ; observations du client jusqu&apos;au {when(inspection.claim.observationsUntil)}</>}.
                  </p>
                  <p className="mt-1 whitespace-pre-line text-[12px] text-muted">{inspection.claim.details}</p>
                  {isOwner && reservation.depositStatus === "authorized" && (
                    <Button type="button" variant="danger" size="sm" className="mt-2" disabled={pending} onClick={() => void capture()}>
                      Prélever {dollars(inspection.claim.amountCents)}
                    </Button>
                  )}
                  {reservation.depositStatus === "captured" && (
                    <div className="mt-2">
                      <p className="text-muted">Montant prélevé sur le dépôt.</p>
                      {isOwner && reservation.status === "in_progress" && (
                        <Button type="button" size="sm" className="mt-2" disabled={pending} onClick={() => void act(() => post(`${base}/inspection/accept`, {}), "Location close.")}>
                          Clore la location
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="mt-2 text-red-600">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="mt-2 text-navy">
              {notice}
            </p>
          )}
        </Card>
      )}

      {inspection.kind === "handover" && (error || notice) && (
        <p role={error ? "alert" : "status"} className={`text-[13px] ${error ? "text-red-600" : "text-navy"}`}>
          {error ?? notice}
        </p>
      )}

      {inspection.kind === "return" && <Comparison handover={handover} returned={inspection} />}

      {inspection.kind === "return" && inspection.readings.temperatureC != null && (
        <p className="text-[13px] text-muted">
          Température affichée au retour : {degreesText(inspection.readings.temperatureC)}
          {handover?.readings.temperatureC != null && ` (remise : ${degreesText(handover.readings.temperatureC)})`}.
        </p>
      )}
      {inspection.notes && <p className="whitespace-pre-line text-[13px]">Notes : {inspection.notes}</p>}
      {inspection.photos.some((photo) => photo.kind === "extra") && (
        <p className="text-[12px] text-muted">
          Photos libres : {inspection.photos.filter((photo) => photo.kind === "extra").length} (dans le rapport et dans SharePoint).
        </p>
      )}
      {inspection.kind === "handover" && inspection.readings.setpointC != null && (
        <p className="text-[13px] text-muted">
          Consigne {degreesText(inspection.readings.setpointC)}
          {inspection.readings.temperatureC != null && `, affichage ${degreesText(inspection.readings.temperatureC)}`}
          {inspection.checklist.frigo ? ` ; groupe frigorifique : ${POINT_STATE_LABEL[inspection.checklist.frigo.state]}` : ""}.
        </p>
      )}
      {dialog}
    </div>
  );
}
