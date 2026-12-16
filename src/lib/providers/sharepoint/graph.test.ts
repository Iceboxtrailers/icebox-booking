import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { GraphFileStore, graphPath, type GraphConfig } from "@/lib/providers/sharepoint/graph";
import { FileStoreError } from "@/lib/providers/sharepoint/types";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown; redirect?: RequestRedirect };

const config: GraphConfig = {
  tenantId: "tenant",
  clientId: "client",
  credential: { kind: "secret", secret: "secret" },
  siteId: "site",
  library: "TEST_Remorques",
};
const GRAPH = "https://graph.microsoft.com/v1.0";

// A fake Microsoft: the token endpoint answers on its own (or as `token` says), every other call goes to `handler`.
function fakeMicrosoft(handler: (call: Call) => Response | Promise<Response>, token?: () => Response, storeConfig: GraphConfig = config) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input),
      method: init.method ?? "GET",
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body,
      redirect: init.redirect,
    };
    calls.push(call);
    if (call.url.startsWith("https://login.microsoftonline.com/")) {
      return token ? token() : Response.json({ access_token: "jeton-test", expires_in: 3600 });
    }
    return handler(call);
  }) as typeof fetch;
  const store = new GraphFileStore(storeConfig, fetchImpl, async (ms) => {
    sleeps.push(ms);
  });
  const graphCalls = () => calls.filter((c) => !c.url.startsWith("https://login.microsoftonline.com/"));
  return { store, calls, graphCalls, sleeps };
}

const notFound = () => Response.json({ error: { code: "itemNotFound", message: "not found" } }, { status: 404 });

describe("SharePoint through Microsoft Graph", () => {
  it("asks for one app token and reuses it", async () => {
    const { store, calls } = fakeMicrosoft(() => Response.json({ id: "i1", name: "a.jpg", size: 3, webUrl: "https://sp/a.jpg" }));
    await store.getItem("d", ["a.jpg"]);
    await store.getItem("d", ["a.jpg"]);
    const tokenCalls = calls.filter((c) => c.url.startsWith("https://login.microsoftonline.com/tenant/oauth2/v2.0/token"));
    assert.equal(tokenCalls.length, 1);
    assert.match(String(tokenCalls[0].body), /grant_type=client_credentials/);
    assert.match(String(tokenCalls[0].body), /scope=https%3A%2F%2Fgraph.microsoft.com%2F.default/);
    assert.equal(calls.at(-1)!.headers.Authorization, "Bearer jeton-test");
  });

  it("finds the library by its name, whatever the case, once", async () => {
    const { store, graphCalls } = fakeMicrosoft(() =>
      Response.json({ value: [{ id: "d1", name: "Documents" }, { id: "d2", name: "test_remorques" }] }),
    );
    assert.equal(await store.libraryDriveId(), "d2");
    assert.equal(await store.libraryDriveId(), "d2");
    assert.equal(graphCalls().length, 1);
    assert.equal(graphCalls()[0].url, `${GRAPH}/sites/site/drives?$select=id,name,webUrl`);
  });

  it("says in words when the library does not exist", async () => {
    const { store } = fakeMicrosoft(() => Response.json({ value: [{ id: "d1", name: "Documents" }] }));
    await assert.rejects(store.libraryDriveId(), (error: unknown) => {
      assert.ok(error instanceof FileStoreError);
      assert.equal(error.code, "library_not_found");
      assert.match(error.message, /« TEST_Remorques » est introuvable/);
      return true;
    });
  });

  it("makes the missing folders one by one, and takes the one made at the same moment elsewhere", async () => {
    const full = `${GRAPH}/drives/d/root:/Remorque%203/2026-11-11%20X%20%28K7Q2XM%29/Remise?$select=id,name,size,webUrl`;
    let fullAsked = 0;
    const { store, graphCalls } = fakeMicrosoft((call) => {
      if (call.method === "GET" && call.url === full) return ++fullAsked === 1 ? notFound() : Response.json({ id: "f3", name: "Remise" });
      if (call.method === "GET" && call.url === `${GRAPH}/drives/d/root:/Remorque%203?$select=id,name,size,webUrl`) return Response.json({ id: "f1", name: "Remorque 3" });
      if (call.method === "GET") return notFound();
      if (call.url === `${GRAPH}/drives/d/items/f1/children`) return Response.json({ id: "f2", name: "2026-11-11 X (K7Q2XM)" }, { status: 201 });
      if (call.url === `${GRAPH}/drives/d/items/f2/children`) return Response.json({ error: { code: "nameAlreadyExists" } }, { status: 409 });
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });
    const folder = await store.ensureFolder("d", ["Remorque 3", "2026-11-11 X (K7Q2XM)", "Remise"]);
    assert.equal(folder.id, "f3");
    const posts = graphCalls().filter((c) => c.method === "POST");
    assert.equal(posts.length, 2);
    assert.deepEqual(JSON.parse(String(posts[0].body)), { name: "2026-11-11 X (K7Q2XM)", folder: {}, "@microsoft.graph.conflictBehavior": "fail" });
  });

  it("sends a small file in one request, replacing the one of the same name", async () => {
    const { store, graphCalls } = fakeMicrosoft(() => Response.json({ id: "r1", name: "Rapport de remise.pdf", size: 5, webUrl: "https://sp/r" }, { status: 201 }));
    const item = await store.uploadFile("d", ["Remorque 3", "Remise"], "Rapport de remise.pdf", new Uint8Array(5), "application/pdf");
    assert.deepEqual(item, { id: "r1", name: "Rapport de remise.pdf", size: 5, webUrl: "https://sp/r" });
    const put = graphCalls()[0];
    assert.equal(put.method, "PUT");
    assert.equal(put.url, `${GRAPH}/drives/d/root:/Remorque%203/Remise/Rapport%20de%20remise.pdf:/content?@microsoft.graph.conflictBehavior=replace`);
    assert.equal(put.headers["Content-Type"], "application/pdf");
  });

  it("sends a large file in pieces of 320 KiB multiples, without the token, to the upload address", async () => {
    const total = 5 * 1024 * 1024;
    const { store, graphCalls } = fakeMicrosoft((call) => {
      if (call.url.endsWith(":/createUploadSession")) return Response.json({ uploadUrl: "https://upload.sp/session-1", expirationDateTime: "2026-12-17T00:00:00Z" });
      if (call.url === "https://upload.sp/session-1") {
        const end = Number(/bytes \d+-(\d+)\//.exec(call.headers["Content-Range"])![1]);
        return end === total - 1
          ? Response.json({ id: "big", name: "Rapport de retour.pdf", size: total }, { status: 201 })
          : Response.json({ nextExpectedRanges: [`${end + 1}-`] }, { status: 202 });
      }
      throw new Error(`unexpected ${call.url}`);
    });
    const item = await store.uploadFile("d", ["Retour"], "Rapport de retour.pdf", new Uint8Array(total), "application/pdf");
    assert.equal(item.id, "big");
    const pieces = graphCalls().filter((c) => c.url === "https://upload.sp/session-1");
    assert.deepEqual(
      pieces.map((c) => c.headers["Content-Range"]),
      [`bytes 0-3932159/${total}`, `bytes 3932160-${total - 1}/${total}`],
    );
    assert.equal(3932160 % (320 * 1024), 0);
    assert.ok(pieces.every((c) => !("Authorization" in c.headers)), "the upload address is pre-authenticated");
    assert.deepEqual(JSON.parse(String(graphCalls()[0].body)), { item: { "@microsoft.graph.conflictBehavior": "replace" } });
  });

  it("waits what SharePoint asks when it throttles, then goes on", async () => {
    let asked = 0;
    const { store, sleeps } = fakeMicrosoft(() =>
      ++asked === 1 ? new Response(null, { status: 429, headers: { "Retry-After": "2" } }) : Response.json({ id: "i1", name: "a", size: 1 }),
    );
    assert.equal((await store.getItem("d", ["a"]))!.id, "i1");
    assert.deepEqual(sleeps, [2000]);
  });

  it("says when the app's secret has expired, or when the site refuses the app", async () => {
    const expired = fakeMicrosoft(
      () => Response.json({}),
      () => Response.json({ error: "invalid_client", error_description: "AADSTS7000222: The provided client secret keys are expired." }, { status: 401 }),
    );
    await assert.rejects(expired.store.getItem("d", ["a"]), /Le secret de l'application SharePoint a expiré/);
    const refused = fakeMicrosoft(() => Response.json({ error: { code: "accessDenied", message: "Access denied" } }, { status: 403 }));
    await assert.rejects(refused.store.getItem("d", ["a"]), /SharePoint refuse l'accès au site IceBox/);
  });

  describe("without a secret, with Vercel's OIDC token", () => {
    function withToken(assertion: () => Promise<string>): GraphConfig {
      return { ...config, credential: { kind: "assertion", assertion } };
    }

    it("shows Entra the Vercel token instead of a secret, asked once per app token", async () => {
      let asked = 0;
      const { store, calls } = fakeMicrosoft(
        () => Response.json({ id: "i1", name: "a.jpg", size: 3 }),
        undefined,
        withToken(async () => `jeton-vercel-${++asked}`),
      );
      await store.getItem("d", ["a.jpg"]);
      await store.getItem("d", ["a.jpg"]);
      const tokenCalls = calls.filter((c) => c.url === "https://login.microsoftonline.com/tenant/oauth2/v2.0/token");
      assert.equal(tokenCalls.length, 1);
      const form = new URLSearchParams(String(tokenCalls[0].body));
      assert.equal(form.get("grant_type"), "client_credentials");
      assert.equal(form.get("client_id"), "client");
      assert.equal(form.get("scope"), "https://graph.microsoft.com/.default");
      assert.equal(form.get("client_assertion_type"), "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
      assert.equal(form.get("client_assertion"), "jeton-vercel-1");
      assert.equal(form.get("client_secret"), null);
      assert.equal(asked, 1);
      assert.equal(calls.at(-1)!.headers.Authorization, "Bearer jeton-test");
    });

    it("says in words when the site has no Vercel token, without calling Entra", async () => {
      const { store, calls } = fakeMicrosoft(
        () => Response.json({}),
        undefined,
        withToken(async () => {
          throw new Error("The 'x-vercel-oidc-token' header is missing from the request.");
        }),
      );
      await assert.rejects(store.getItem("d", ["a"]), (error: unknown) => {
        assert.ok(error instanceof FileStoreError);
        assert.equal(error.code, "oidc_token_missing");
        assert.match(error.message, /jeton Vercel/);
        assert.match(error.message, /OIDC Federation/);
        return true;
      });
      assert.equal(calls.length, 0);
    });

    it("says in words when Entra does not trust this Vercel site, not that a secret expired", async () => {
      const { store } = fakeMicrosoft(
        () => Response.json({}),
        () =>
          Response.json(
            {
              error: "invalid_client",
              error_description: "AADSTS700213: No matching federated identity record found for presented assertion subject.",
            },
            { status: 401 },
          ),
        withToken(async () => "jeton-vercel"),
      );
      await assert.rejects(store.getItem("d", ["a"]), (error: unknown) => {
        assert.ok(error instanceof FileStoreError);
        assert.match(error.message, /Entra refuse le jeton de ce site Vercel/);
        assert.doesNotMatch(error.message, /secret/);
        return true;
      });
    });
  });

  it("follows the redirect of a smaller copy without the token, and returns null while it is not ready", async () => {
    const { store, calls } = fakeMicrosoft((call) => {
      if (call.url === `${GRAPH}/drives/d/items/p1/thumbnails/0/c1024x1024/content`) {
        return new Response(null, { status: 302, headers: { Location: "https://cdn.sp/thumb-p1" } });
      }
      if (call.url === "https://cdn.sp/thumb-p1") return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/jpeg" } });
      return notFound();
    });
    const copy = await store.thumbnail("d", "p1", "medium");
    assert.deepEqual([...copy!.bytes], [1, 2, 3]);
    assert.equal(copy!.contentType, "image/jpeg");
    const redirect = calls.find((c) => c.url.endsWith("/c1024x1024/content"))!;
    assert.equal(redirect.redirect, "manual");
    const cdn = calls.find((c) => c.url === "https://cdn.sp/thumb-p1")!;
    assert.deepEqual(cdn.headers, {}, "no token sent to the pre-authenticated address");
    assert.equal(await store.thumbnail("d", "p2", "small"), null);
  });

  it("writes paths the way Graph wants them", () => {
    assert.equal(
      graphPath(["Remorque 3", "2026-11-11 Traiteur Exemple inc. (K7Q2XM)", "Remise Preuve d'assurance.jpg"]),
      "Remorque%203/2026-11-11%20Traiteur%20Exemple%20inc.%20%28K7Q2XM%29/Remise%20Preuve%20d%27assurance.jpg",
    );
    assert.equal(graphPath(["Retour Problème 1 - Carrosserie.jpg"]), "Retour%20Probl%C3%A8me%201%20-%20Carrosserie.jpg");
  });
});
