import { NextResponse } from "next/server";
import { getCurrentClientId } from "@/lib/session";
import { RATE_RULES, rejectIfOverLimit } from "@/lib/rate-limit";
import { MIN_QUERY_LENGTH, isSessionToken, suggestAddresses } from "@/lib/geo/places";

// Address suggestions for the delivery field. Only a client with a booking session may ask (it is a paid Google call),
// and any failure answers "no suggestions": the field then works as a plain text box.
export async function GET(request: Request) {
  const clientId = await getCurrentClientId();
  if (!clientId) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const session = url.searchParams.get("s");
  if (q.length < MIN_QUERY_LENGTH || !isSessionToken(session)) {
    return NextResponse.json({ suggestions: [] }, { headers: { "Cache-Control": "no-store" } });
  }

  const limited = await rejectIfOverLimit(RATE_RULES.addressSuggest, clientId);
  if (limited) return NextResponse.json({ suggestions: [] }, { headers: { "Cache-Control": "no-store" } });

  try {
    const suggestions = await suggestAddresses(q, session);
    return NextResponse.json({ suggestions }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Address suggestions failed", error);
    return NextResponse.json({ suggestions: [] }, { headers: { "Cache-Control": "no-store" } });
  }
}
