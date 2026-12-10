// Address suggestions while the client types, through the Google Places API (New), called from the server so the
// key never reaches the browser. The suggestions only fill a text field: the address is still looked up for the
// transport distance when the step is saved, as before.

// Lévis: results near the depot come first (a bias, not a limit: a delivery can be anywhere in Québec).
const BIAS = { latitude: 46.8, longitude: -71.18, radiusMeters: 50_000 };
const MAX_SUGGESTIONS = 5;

export const MIN_QUERY_LENGTH = 3;
export const MAX_QUERY_LENGTH = 120;

// A random token the browser makes for one typing session: Google bills a whole session (all the keystrokes up to the
// choice) once, instead of every keystroke.
export const isSessionToken = (value: string | null): value is string => !!value && /^[A-Za-z0-9-]{8,64}$/.test(value);

type PlacesResponse = { suggestions?: { placePrediction?: { text?: { text?: string } } }[] };

export async function suggestAddresses(
  input: string,
  sessionToken: string,
  { apiKey = process.env.GOOGLE_MAPS_API_KEY, fetchImpl = fetch }: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<string[]> {
  const query = input.trim().slice(0, MAX_QUERY_LENGTH);
  if (!apiKey || query.length < MIN_QUERY_LENGTH) return [];

  const res = await fetchImpl("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "suggestions.placePrediction.text.text",
    },
    body: JSON.stringify({
      input: query,
      sessionToken,
      languageCode: "fr-CA",
      includedRegionCodes: ["ca"],
      locationBias: {
        circle: { center: { latitude: BIAS.latitude, longitude: BIAS.longitude }, radius: BIAS.radiusMeters },
      },
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Google Places ${res.status}: ${detail.slice(0, 300)}`);
  }

  const data = (await res.json()) as PlacesResponse;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const suggestion of data.suggestions ?? []) {
    const text = suggestion.placePrediction?.text?.text?.trim();
    if (text && !seen.has(text)) {
      seen.add(text);
      out.push(text);
    }
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}
