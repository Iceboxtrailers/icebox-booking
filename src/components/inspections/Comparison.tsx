"use client";

import { useState } from "react";
import { ImageOff } from "lucide-react";
import { PHOTO_ANGLES, POINT_CHANGE_LABEL, POINT_STATE_LABEL, compareChecklists, pointById } from "@/lib/inspections/checklist";
import type { InspectionView, PhotoView } from "@/lib/inspections/view-types";
import { ZoomViewer, type ZoomPair } from "./ZoomViewer";

function Thumb({ url, caption }: { url: string | null | undefined; caption: string }) {
  return (
    <figure className="m-0">
      <div className="aspect-[4/3] overflow-hidden rounded-md bg-subtle">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={caption} loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-muted">
            <ImageOff size={18} aria-label="Pas de photo" />
          </div>
        )}
      </div>
      <figcaption className="mt-0.5 text-[11px] text-muted">{caption}</figcaption>
    </figure>
  );
}

const angleOf = (inspection: InspectionView | null, slot: string): PhotoView | undefined =>
  inspection?.photos.find((photo) => photo.kind === "angle" && photo.slot === slot);

// The return beside the handover: the 8 views in pairs (a tap opens them on the whole screen, with a toggle), then the
// grid point by point, new damage in red.
export function Comparison({ handover, returned }: { handover: InspectionView | null; returned: InspectionView }) {
  const [zoom, setZoom] = useState<number | null>(null);
  const pairs: (ZoomPair & { smallHandover: string | null; smallReturn: string | null })[] = PHOTO_ANGLES.map((angle) => {
    const before = angleOf(handover, angle.id);
    const after = angleOf(returned, angle.id);
    return {
      title: `${angle.number}. ${angle.label}`,
      handover: before?.large ?? null,
      return: after?.large ?? null,
      smallHandover: before?.small ?? null,
      smallReturn: after?.small ?? null,
    };
  });
  const rows = compareChecklists(handover?.checklist ?? null, returned.checklist, returned.trailerSize);
  const closeUps = returned.photos.filter((photo) => photo.kind === "issue");

  return (
    <section aria-labelledby="comparison-title" className="space-y-4">
      <div>
        <h2 id="comparison-title" className="font-heading text-lg">
          Comparer la remise et le retour
        </h2>
        {!handover && <p className="text-[13px] text-warn-text">Aucune inspection de remise dans la console : comparez à la main.</p>}
        <p className="text-[12px] text-muted">Touchez une paire pour l&apos;agrandir et passer de la remise au retour au même endroit.</p>
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {pairs.map((pair, index) => (
          <li key={pair.title}>
            <button
              type="button"
              onClick={() => setZoom(index)}
              className="w-full rounded-lg border border-border-light bg-white p-2 text-left hover:border-border"
              aria-label={`Agrandir ${pair.title}`}
            >
              <div className="mb-1 text-[12px] font-medium">{pair.title}</div>
              <div className="grid grid-cols-2 gap-1.5">
                <Thumb url={pair.smallHandover} caption="Remise" />
                <Thumb url={pair.smallReturn} caption="Retour" />
              </div>
            </button>
          </li>
        ))}
      </ul>

      <div>
        <h3 className="mb-1.5 text-[14px] font-medium">Grille : remise → retour</h3>
        <div className="overflow-hidden rounded-lg border border-border-light bg-white">
          <table className="w-full text-[13px]">
            <thead className="bg-subtle text-left text-[11px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-2 py-1.5 font-medium">Point</th>
                <th className="px-2 py-1.5 font-medium">Remise</th>
                <th className="px-2 py-1.5 font-medium">Retour</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const fresh = row.change === "new_damage";
                return (
                  <tr key={row.point.id} className={`border-t border-border-light align-top ${fresh ? "bg-red-50" : ""}`}>
                    <td className="px-2 py-1.5">
                      <div className="font-medium">
                        {row.point.number}. {row.point.label}
                      </div>
                      {row.change !== "same" && (
                        <div className={`text-[12px] ${fresh ? "font-semibold text-red-700" : "text-muted"}`}>{POINT_CHANGE_LABEL[row.change]}</div>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      {row.handover ? POINT_STATE_LABEL[row.handover.state] : "—"}
                      {row.handover?.note && <div className="text-[12px] text-muted">{row.handover.note}</div>}
                    </td>
                    <td className={`px-2 py-1.5 ${fresh ? "text-red-700" : ""}`}>
                      {row.return ? POINT_STATE_LABEL[row.return.state] : "—"}
                      {row.return?.note && <div className="text-[12px]">{row.return.note}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {closeUps.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-[14px] font-medium">Photos de près au retour</h3>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {closeUps.map((photo) => (
              <li key={photo.id}>
                <a href={photo.large ?? undefined} target="_blank" rel="noreferrer">
                  <Thumb url={photo.small} caption={`Problème ${photo.seq ?? ""} — ${pointById(photo.pointId ?? "")?.label ?? ""}`} />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {zoom !== null && <ZoomViewer pairs={pairs} start={zoom} onClose={() => setZoom(null)} />}
    </section>
  );
}
