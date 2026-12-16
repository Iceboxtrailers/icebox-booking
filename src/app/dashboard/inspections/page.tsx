import Link from "next/link";
import { redirect } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { addDays, quebecDay } from "@/lib/dates";
import { fileStoreMode, sharePointSecretReminder } from "@/lib/providers/sharepoint";
import { inspectionsBoard, type BoardRow } from "@/lib/inspections/view";
import { quebecDateTime } from "@/lib/inspections/quebec-time";
import { Card } from "@/components/ui/Card";
import { buttonClassName } from "@/components/ui/Button";
import { StartInspectionButton } from "@/components/inspections/StartInspectionButton";

export const dynamic = "force-dynamic";

const dayLabel = (iso: string | null, today: string) => {
  if (!iso) return "—";
  if (iso === today) return "Aujourd'hui";
  if (iso === addDays(today, 1)) return "Demain";
  return new Intl.DateTimeFormat("fr-CA", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
};

function Chip({ tone, children }: { tone: "muted" | "warn" | "red" | "navy"; children: React.ReactNode }) {
  const colors = {
    muted: "bg-subtle text-muted",
    warn: "bg-warn-soft text-warn-text",
    red: "bg-red-50 text-red-700",
    navy: "bg-tint text-navy",
  }[tone];
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${colors}`}>{children}</span>;
}

function Row({ row, today, kind }: { row: BoardRow; today: string; kind: "handover" | "return" | "ongoing" }) {
  const when = kind === "handover" ? row.pickupDay : row.returnDay;
  const time = kind === "handover" ? row.pickupTime : row.returnTime;
  const late = when !== null && when < today && (kind === "handover" ? !row.handover || row.handover.status !== "completed" : !row.return);
  const inspection = kind === "handover" ? row.handover : row.return;
  return (
    <li className="flex flex-col gap-2 border-t border-border-light px-3 py-3 first:border-t-0 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium">
          {row.trailer} · {row.client}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
          <span>
            {kind === "handover" ? "Départ" : "Retour"} : {dayLabel(when, today)}
            {time ? ` à ${time}` : ""} · {row.transport} · Réf. {row.ref}
          </span>
          {late && <Chip tone="red">En retard</Chip>}
          {inspection?.status === "draft" && <Chip tone="warn">Commencée</Chip>}
          {inspection?.filingStatus === "failed" && <Chip tone="warn">Pas encore classée</Chip>}
          {kind !== "handover" && row.decision?.status === "issue" && <Chip tone="red">Nouveau dommage : décision du propriétaire</Chip>}
          {kind !== "handover" && row.decision?.status === "pending" && <Chip tone="navy">Inspecté, à accepter</Chip>}
          {kind !== "handover" && row.decision?.deadline && row.decision.status !== "accepted" && (
            <span>Résultat au client d&apos;ici le {quebecDateTime(new Date(row.decision.deadline))}</span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {kind === "handover" &&
          (row.handover ? (
            <Link href={`/dashboard/inspections/${row.handover.id}`} className={buttonClassName("cta", "sm")}>
              Reprendre la remise
            </Link>
          ) : (
            <StartInspectionButton reservationId={row.reservationId} kind="handover" label="Faire la remise" />
          ))}
        {kind !== "handover" &&
          (row.return ? (
            <Link href={`/dashboard/inspections/${row.return.id}`} className={buttonClassName(row.return.status === "draft" ? "cta" : "default", "sm")}>
              {row.return.status === "draft" ? "Reprendre le retour" : "Voir et comparer"}
            </Link>
          ) : (
            <StartInspectionButton reservationId={row.reservationId} kind="return" label="Faire le retour" />
          ))}
        {kind !== "handover" && row.handover?.status === "completed" && !row.return && (
          <Link href={`/dashboard/inspections/${row.handover.id}`} className={buttonClassName("default", "sm")}>
            Remise
          </Link>
        )}
      </div>
    </li>
  );
}

function Section({ title, empty, rows, today, kind }: { title: string; empty: string; rows: BoardRow[]; today: string; kind: "handover" | "return" | "ongoing" }) {
  return (
    <section className="mb-6">
      <h2 className="mb-2 text-[15px] font-medium">
        {title} <span className="text-muted">({rows.length})</span>
      </h2>
      {rows.length === 0 ? (
        <p className="text-[13px] text-muted">{empty}</p>
      ) : (
        <Card>
          <ul>
            {rows.map((row) => (
              <Row key={row.reservationId} row={row} today={today} kind={kind} />
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

export default async function InspectionsPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/admin/login?callbackUrl=/dashboard/inspections");
  const mode = fileStoreMode();
  if (!mode) {
    return (
      <div>
        <h1 className="font-heading mb-3 text-2xl">Inspections</h1>
        <p className="text-[14px] text-muted">
          Les inspections de remise et de retour ne sont pas encore en service : SharePoint n&apos;est pas branché.
        </p>
      </div>
    );
  }
  const today = quebecDay();
  const board = await inspectionsBoard(today);
  const secret = admin.role === "owner" ? sharePointSecretReminder() : null;

  return (
    <div>
      <h1 className="font-heading mb-1 text-2xl">Inspections</h1>
      <p className="mb-4 text-[13px] text-muted">Remises et retours d&apos;aujourd&apos;hui et de demain, puis les locations en cours.</p>
      {mode === "local" && (
        <p className="mb-4 rounded-md border border-warn-line bg-warn-soft px-3 py-2 text-[12px] text-warn-text">
          Essai : SharePoint simulé, les fichiers restent sur cet ordinateur.
        </p>
      )}
      {secret && (
        <p role="alert" className="mb-4 flex items-start gap-2 rounded-md border border-warn-line bg-warn-soft px-3 py-2 text-[13px] text-warn-text">
          <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
          Le secret de l&apos;application SharePoint expire le {secret.expiresOn} ({secret.daysLeft} jour{secret.daysLeft > 1 ? "s" : ""}) : créez-en un
          nouveau dans Entra et collez-le dans Vercel.
        </p>
      )}
      <Section title="À remettre" empty="Aucune remise aujourd'hui ni demain." rows={board.handovers} today={today} kind="handover" />
      <Section title="Retours" empty="Aucun retour aujourd'hui ni demain." rows={board.returns} today={today} kind="return" />
      <Section title="Locations en cours" empty="Aucune autre location en cours." rows={board.ongoing} today={today} kind="ongoing" />
    </div>
  );
}
