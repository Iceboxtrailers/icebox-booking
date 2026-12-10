import { NextResponse } from "next/server";
import { addDays, isRealIsoDate, quebecDay } from "@/lib/dates";
import { TRAILER_SIZE } from "@/lib/constants";
import { MAX_CALENDAR_DAYS, nightlyFree } from "@/lib/public-availability";
import { loadFleetAndHeld } from "@/lib/public-availability-db";
import { RATE_RULES, clientIp, rejectIfOverLimit } from "@/lib/rate-limit";

// Which nights each model can be rented, for the public calendar. Nothing about clients: for each model one
// character per night, "1" when a trailer of that model is free that night, "0" when none is.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limited = await rejectIfOverLimit(RATE_RULES.publicAvailability, clientIp(request));
  if (limited) return limited;

  const url = new URL(request.url);
  const today = quebecDay();
  const from = url.searchParams.get("from") ?? today;
  const days = Number(url.searchParams.get("days") ?? 62);
  if (!isRealIsoDate(from) || !Number.isInteger(days) || days < 1 || days > MAX_CALENDAR_DAYS) {
    return NextResponse.json({ error: "Période invalide" }, { status: 400 });
  }

  try {
    const { fleet, held } = await loadFleetAndHeld(from, addDays(from, days));
    return NextResponse.json(
      { today, from, days, sizes: TRAILER_SIZE, free: nightlyFree(fleet, held, from, days) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("public calendar failed", error);
    return NextResponse.json({ error: "Disponibilités indisponibles pour le moment" }, { status: 503 });
  }
}
