import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkHandoverDeposit } from "@/lib/reservations/handover";

const now = new Date("2026-12-16T15:00:00Z");
const held = { depositStatus: "authorized", depositExpiresAt: new Date("2026-12-22T15:00:00Z"), returnDate: new Date("2026-12-20T00:00:00Z") };

describe("no trailer leaves without an active deposit hold", () => {
  it("lets it go with a hold that lasts until the return", () => {
    assert.deepEqual(checkHandoverDeposit(held, { role: "employee", now }), { ok: true, waived: false });
  });

  it("refuses without a hold, or with an expired one", () => {
    const none = checkHandoverDeposit({ ...held, depositStatus: "none" }, { role: "owner", now });
    assert.equal(none.ok, false);
    assert.equal(!none.ok && none.code, "deposit_required");
    const expired = checkHandoverDeposit({ ...held, depositExpiresAt: new Date("2026-12-15T00:00:00Z") }, { role: "owner", now });
    assert.equal(!expired.ok && expired.code, "deposit_required");
    assert.equal(!expired.ok && expired.status, 409);
  });

  it("warns when the hold ends before the return, and goes on once that is acknowledged", () => {
    const short = { ...held, returnDate: new Date("2026-12-28T00:00:00Z") };
    const refused = checkHandoverDeposit(short, { role: "employee", now });
    assert.equal(!refused.ok && refused.code, "deposit_expires_before_return");
    assert.deepEqual(checkHandoverDeposit(short, { role: "employee", now, acknowledgeDepositExpiry: true }), { ok: true, waived: false });
  });

  it("lets only the owner waive it (deposit taken another way)", () => {
    const refused = checkHandoverDeposit({ ...held, depositStatus: "none" }, { role: "employee", now, waiveDeposit: true });
    assert.equal(!refused.ok && refused.status, 403);
    assert.equal(!refused.ok && refused.code, "owner_only");
    assert.deepEqual(checkHandoverDeposit({ ...held, depositStatus: "none" }, { role: "owner", now, waiveDeposit: true }), { ok: true, waived: true });
  });
});
