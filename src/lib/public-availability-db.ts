import { prisma } from "@/lib/prisma";
import { SLOT_HOLDING_STATUSES } from "@/lib/constants";
import type { TrailerSize } from "@/lib/constants";
import type { FleetTrailer, HeldRange } from "@/lib/public-availability";

// The rentable trailers (not in maintenance or retired) and the bookings that hold a trailer, as plain dates: the
// same rules as the booking flow (a pending or cancelled booking holds nothing). Nothing about the client is read.
export async function loadFleetAndHeld(from: string, toExclusive: string): Promise<{ fleet: FleetTrailer[]; held: HeldRange[] }> {
  const [trailers, bookings] = await Promise.all([
    prisma.trailer.findMany({ where: { status: "available" }, select: { id: true, size: true } }),
    prisma.reservation.findMany({
      where: {
        status: { in: [...SLOT_HOLDING_STATUSES] },
        trailerId: { not: null },
        pickupDate: { lt: new Date(`${toExclusive}T00:00:00Z`) },
        returnDate: { gt: new Date(`${from}T00:00:00Z`) },
      },
      select: { trailerId: true, pickupDate: true, returnDate: true },
    }),
  ]);
  return {
    fleet: trailers.map((t) => ({ id: t.id, size: t.size as TrailerSize })),
    held: bookings.flatMap((b) =>
      b.trailerId && b.pickupDate && b.returnDate
        ? [{ trailerId: b.trailerId, start: b.pickupDate.toISOString().slice(0, 10), end: b.returnDate.toISOString().slice(0, 10) }]
        : [],
    ),
  };
}
