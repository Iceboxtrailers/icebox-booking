import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentClientId } from "@/lib/session";
import { WizardShell } from "@/components/wizard/WizardShell";
import { AvailabilityList } from "@/components/forms/AvailabilityList";
import { stepIndexForSegment } from "@/lib/wizard";
import { searchAvailability } from "@/lib/availability";
import { TRAILER_SIZE, deliveryTrips } from "@/lib/constants";
import type { DateRangeType, DeliveryOption } from "@/lib/constants";

export default async function DisponibilitesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ size?: string }>;
}) {
  const { id } = await params;
  const { size: sizeParam } = await searchParams;
  const preferredSize = TRAILER_SIZE.find((s) => s === sizeParam);
  const clientId = await getCurrentClientId();
  if (!clientId) redirect(`/login?callbackUrl=/reservation/${id}/disponibilites`);

  const reservation = await prisma.reservation.findUnique({ where: { id } });
  if (!reservation || reservation.clientId !== clientId) notFound();
  if (reservation.status !== "pending") redirect(`/reservation/${id}/confirmation`);

  if (!reservation.pickupDate || !reservation.returnDate) {
    redirect(`/reservation/${id}/remorque-dates`);
  }

  const candidates = await searchAvailability({
    dateRangeType: reservation.dateRangeType as DateRangeType,
    start: reservation.pickupDate.toISOString().slice(0, 10),
    end: reservation.returnDate.toISOString().slice(0, 10),
    flexWindowDays: reservation.flexWindowDays,
    excludeReservationId: reservation.id,
  });

  return (
    <WizardShell step={stepIndexForSegment("disponibilites")}>
      <AvailabilityList
        reservationId={id}
        candidates={candidates}
        preferredSize={preferredSize}
        deliveryFeeCents={reservation.deliveryFeeCents}
        deliveryDistanceKm={reservation.deliveryDistanceKm}
        deliveryTrips={deliveryTrips(reservation.deliveryOption as DeliveryOption)}
      />
    </WizardShell>
  );
}
