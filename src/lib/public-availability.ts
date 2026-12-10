import { addDays, nights } from "@/lib/dates";
import { computeTaxBreakdown, computeTotalCents } from "@/lib/pricing";
import { DEPOSIT_AMOUNT_CENTS, TRAILER_SIZE } from "@/lib/constants";
import type { TrailerSize } from "@/lib/constants";

// What the public calendar knows, and nothing about who booked: the trailers that can be rented and the date ranges
// they are held for. Dates are "YYYY-MM-DD"; a booking holds its trailer from `start` up to the morning of `end`
// (end-exclusive), so one trailer can come back and leave again on the same day.
export type FleetTrailer = { id: string; size: TrailerSize };
export type HeldRange = { trailerId: string; start: string; end: string };

// The longest range the calendar answers for, and the longest rental (the booking flow's own limit).
export const MAX_CALENDAR_DAYS = 400;
export const MAX_RENTAL_NIGHTS = 365;

export function trailerIsFree(trailerId: string, held: HeldRange[], start: string, end: string): boolean {
  return !held.some((range) => range.trailerId === trailerId && range.start < end && start < range.end);
}

// A period is available for a size only when ONE trailer of that size is free for all of it: a trailer free at the
// start and another free at the end do not make the period available.
export function freeTrailerIds(size: TrailerSize, fleet: FleetTrailer[], held: HeldRange[], start: string, end: string): string[] {
  return fleet.filter((trailer) => trailer.size === size && trailerIsFree(trailer.id, held, start, end)).map((trailer) => trailer.id);
}

// For each size, one character per night from `from`: "1" when some trailer of the size is free that night, "0"
// when none is (or the size has no trailer at all).
export function nightlyFree(fleet: FleetTrailer[], held: HeldRange[], from: string, count: number): Record<TrailerSize, string> {
  const out = Object.fromEntries(TRAILER_SIZE.map((size) => [size, ""])) as Record<TrailerSize, string>;
  for (let i = 0; i < count; i++) {
    const night = addDays(from, i);
    const next = addDays(night, 1);
    for (const size of TRAILER_SIZE) out[size] += freeTrailerIds(size, fleet, held, night, next).length > 0 ? "1" : "0";
  }
  return out;
}

// The earliest start, from `after` on, for which a trailer of the size is free for as many nights as asked.
export function nextAvailableStart(
  size: TrailerSize,
  fleet: FleetTrailer[],
  held: HeldRange[],
  durationNights: number,
  after: string,
  horizonDays = 180,
): string | null {
  for (let i = 0; i <= horizonDays; i++) {
    const start = addDays(after, i);
    if (freeTrailerIds(size, fleet, held, start, addDays(start, durationNights)).length > 0) return start;
  }
  return null;
}

export type Quote = {
  size: TrailerSize;
  nights: number;
  rentalCents: number;
  gstCents: number;
  qstCents: number;
  totalCents: number;
  // The security deposit is a hold on the card, never part of the total.
  depositCents: number;
};

// The price with the booking flow's own engine (pricing.ts), before any transport.
export function quoteFor(size: TrailerSize, start: string, end: string): Quote {
  const rentalCents = computeTotalCents(size, start, end);
  const tax = computeTaxBreakdown(rentalCents);
  return {
    size,
    nights: nights(start, end),
    rentalCents,
    gstCents: tax.gstCents,
    qstCents: tax.qstCents,
    totalCents: tax.totalWithTaxCents,
    depositCents: DEPOSIT_AMOUNT_CENTS,
  };
}
