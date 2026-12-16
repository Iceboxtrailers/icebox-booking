import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { graphConfig, ICEBOX_SITE_ID, inspectionsEnabled, sharePointSecretReminder } from "@/lib/providers/sharepoint";

const KEYS = [
  "SHAREPOINT_TENANT_ID",
  "SHAREPOINT_CLIENT_ID",
  "SHAREPOINT_CLIENT_SECRET",
  "SHAREPOINT_LIBRARY",
  "SHAREPOINT_SITE_ID",
  "SHAREPOINT_SECRET_EXPIRES",
  "SHAREPOINT_PROVIDER",
  "VERCEL",
] as const;

describe("which SharePoint, and how the site proves who it is", () => {
  const saved: Partial<Record<(typeof KEYS)[number], string>> = {};

  beforeEach(() => {
    for (const key of KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    // What is in Vercel (Production) since 16 December 2026: no secret.
    process.env.SHAREPOINT_TENANT_ID = "tenant";
    process.env.SHAREPOINT_CLIENT_ID = "client";
    process.env.SHAREPOINT_LIBRARY = "TEST_Remorques";
  });

  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("on Vercel without a secret, shows Entra the deployment's OIDC token, for the IceBox site", () => {
    process.env.VERCEL = "1";
    const config = graphConfig();
    assert.equal(config?.credential.kind, "assertion");
    assert.equal(config?.siteId, ICEBOX_SITE_ID);
    assert.equal(config?.library, "TEST_Remorques");
    assert.equal(inspectionsEnabled(), true);
  });

  it("uses the secret when there is one, even on Vercel", () => {
    process.env.VERCEL = "1";
    process.env.SHAREPOINT_CLIENT_SECRET = "secret";
    assert.deepEqual(graphConfig()?.credential, { kind: "secret", secret: "secret" });
  });

  it("stays off outside Vercel without a secret, and without a library", () => {
    assert.equal(graphConfig(), null);
    assert.equal(inspectionsEnabled(), false);
    process.env.VERCEL = "1";
    delete process.env.SHAREPOINT_LIBRARY;
    assert.equal(graphConfig(), null);
    assert.equal(inspectionsEnabled(), false);
  });

  it("reminds the owner a month before a secret ends, never with the OIDC token", () => {
    process.env.VERCEL = "1";
    process.env.SHAREPOINT_SECRET_EXPIRES = "2027-01-10";
    const now = new Date("2026-12-20T12:00:00Z");
    assert.equal(sharePointSecretReminder(now), null);
    process.env.SHAREPOINT_CLIENT_SECRET = "secret";
    assert.deepEqual(sharePointSecretReminder(now), { expiresOn: "2027-01-10", daysLeft: 21 });
  });
});
