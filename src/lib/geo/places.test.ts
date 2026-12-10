import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isSessionToken, suggestAddresses } from "./places";

const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("suggestAddresses", () => {
  it("asks Google with the key, the session and a bias near Lévis, and returns the texts", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(
        JSON.stringify({
          suggestions: [
            { placePrediction: { text: { text: "1005 Rue du Parc-Industriel, Lévis, QC, Canada" } } },
            { queryPrediction: { text: { text: "ignored: not a place" } } },
            { placePrediction: { text: { text: "1005 Rue du Parc-Industriel, Lévis, QC, Canada" } } },
            { placePrediction: { text: { text: "1005 Rue Saint-Jean, Québec, QC, Canada" } } },
          ],
        }),
      );
    }) as unknown as typeof fetch;

    const out = await suggestAddresses("1005 rue du parc", "token-12345678", { apiKey: "k", fetchImpl });
    assert.deepEqual(out, ["1005 Rue du Parc-Industriel, Lévis, QC, Canada", "1005 Rue Saint-Jean, Québec, QC, Canada"]);
    assert.ok(seen);
    const call = seen as { url: string; init: RequestInit };
    assert.equal(call.url, "https://places.googleapis.com/v1/places:autocomplete");
    assert.equal((call.init.headers as Record<string, string>)["X-Goog-Api-Key"], "k");
    const body = JSON.parse(String(call.init.body));
    assert.equal(body.sessionToken, "token-12345678");
    assert.deepEqual(body.includedRegionCodes, ["ca"]);
    assert.equal(body.locationBias.circle.radius, 50_000);
  });

  it("does not call Google for a short text or without a key", async () => {
    const fetchImpl = (async () => {
      throw new Error("must not be called");
    }) as unknown as typeof fetch;
    assert.deepEqual(await suggestAddresses("10", "token-12345678", { apiKey: "k", fetchImpl }), []);
    assert.deepEqual(await suggestAddresses("1005 rue du parc", "token-12345678", { apiKey: "", fetchImpl }), []);
  });

  it("keeps at most five suggestions and survives an empty answer", async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ placePrediction: { text: { text: `${i} rue Test` } } }));
    assert.equal((await suggestAddresses("rue test", "token-12345678", { apiKey: "k", fetchImpl: answer({ suggestions: many }) })).length, 5);
    assert.deepEqual(await suggestAddresses("rue test", "token-12345678", { apiKey: "k", fetchImpl: answer({}) }), []);
  });

  it("throws when Google refuses (the route turns that into no suggestions)", async () => {
    await assert.rejects(suggestAddresses("rue test", "token-12345678", { apiKey: "k", fetchImpl: answer({ error: "denied" }, 403) }), /Google Places 403/);
  });
});

describe("isSessionToken", () => {
  it("accepts a UUID and refuses anything odd", () => {
    assert.ok(isSessionToken("3f2b8c1e-5d44-4b0e-9a57-0c1d2e3f4a5b"));
    for (const bad of [null, "", "short", "a b c d e f g h", "x".repeat(65), "<script>alert(1)</script>"]) assert.equal(isSessionToken(bad), false);
  });
});
