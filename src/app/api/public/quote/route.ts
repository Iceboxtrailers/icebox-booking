import { NextResponse } from "next/server";
import { addDays, isRealIsoDate, nights, quebecDay } from "@/lib/dates";
import { TRAILER_SIZE } from "@/lib/constants";
import type { TrailerSize } from "@/lib/constants";
import { MAX_RENTAL_NIGHTS, freeTrailerIds, nextAvailableStart, quoteFor } from "@/lib/public-availability";
import { loadFleetAndHeld } from "@/lib/public-availability-db";
import { RATE_RULES, clientIp, rejectIfOverLimit } from "@/lib/rate-limit";

// For a period: is the chosen model available (one trailer free for all of it), what does it cost, which other
// models are free on the same dates, and, when none is, the nearest start for the same number of nights.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limited = await rejectIfOverLimit(RATE_RULES.publicAvailability, clientIp(request));
  if (limited) return limited;

  const url = new URL(request.url);
  const start = url.searchParams.get("start") ?? "";
  const end = url.searchParams.get("end") ?? "";
  const sizeParam = url.searchParams.get("size");
  const size = TRAILER_SIZE.find((s) => s === sizeParam) as TrailerSize | undefined;
  const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

  if (!isRealIsoDate(start) || !isRealIsoDate(end)) return bad("Dates invalides");
  if (start < quebecDay()) return bad("La date de ramassage est passée");
  if (end <= start) return bad("La date de retour doit être après la date de ramassage");
  if (nights(start, end) > MAX_RENTAL_NIGHTS) return bad(`Une location ne peut pas dépasser ${MAX_RENTAL_NIGHTS} jours`);

  try {
    // Wide enough for a search of the nearest free start after the dates asked.
    const { fleet, held } = await loadFleetAndHeld(start, addDays(end, 200));
    const options = TRAILER_SIZE.map((s) => ({
      ...quoteFor(s, start, end),
      available: freeTrailerIds(s, fleet, held, start, end).length > 0,
    }));
    const chosen = options.find((option) => option.size === size);
    let suggestion: { start: string; end: string } | null = null;
    if (chosen && !chosen.available) {
      const duration = nights(start, end);
      const next = nextAvailableStart(chosen.size, fleet, held, duration, addDays(start, 1), 180);
      if (next) suggestion = { start: next, end: addDays(next, duration) };
    }
    return NextResponse.json({ start, end, nights: nights(start, end), options, selected: size ?? null, suggestion }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("public quote failed", error);
    return NextResponse.json({ error: "Disponibilités indisponibles pour le moment" }, { status: 503 });
  }
}
