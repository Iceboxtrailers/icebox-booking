import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentClientId } from "@/lib/session";
import { WizardShell } from "@/components/wizard/WizardShell";
import { DepositForm } from "@/components/forms/DepositForm";
import { stepIndexForSegment } from "@/lib/wizard";
import { getPaymentProvider } from "@/lib/providers/payment";

export default async function DepotPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const clientId = await getCurrentClientId();
  if (!clientId) redirect(`/login?callbackUrl=/reservation/${id}/depot`);

  const reservation = await prisma.reservation.findUnique({
    where: { id },
    include: { contract: true },
  });
  if (!reservation || reservation.clientId !== clientId) notFound();
  if (reservation.status !== "pending") redirect(`/reservation/${id}/confirmation`);
  if (reservation.contract?.signatureStatus !== "signed") redirect(`/reservation/${id}/contrat`);

  const saved = reservation.depositStatus === "card_on_file" || reservation.depositStatus === "authorized";
  // The card already saved (the client came back to this step): its brand and last digits are shown, never the number.
  const savedCard = saved && reservation.stripePaymentMethodId ? await getPaymentProvider().getCardSummary(reservation.stripePaymentMethodId) : null;

  return (
    <WizardShell step={stepIndexForSegment("depot")}>
      <Suspense>
        <DepositForm
          reservationId={id}
          initiallySaved={saved}
          initialCard={savedCard}
        />
      </Suspense>
    </WizardShell>
  );
}
