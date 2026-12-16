import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { quebecDateTime } from "@/lib/inspections/quebec-time";
import { whenInQuebec } from "@/lib/inspections/report-pdf";

describe("Québec date and time in words", () => {
  it("is the same on the phone, in the console and in the reports", () => {
    for (const iso of ["2026-12-16T19:32:00Z", "2026-07-01T04:05:00Z", "2026-03-08T07:30:00Z", "2026-11-01T05:59:00Z"]) {
      assert.equal(quebecDateTime(new Date(iso)), whenInQuebec(new Date(iso)), iso);
    }
    assert.equal(quebecDateTime(new Date("2026-12-16T19:32:00Z")), "16 décembre 2026 à 14 h 32");
    assert.equal(quebecDateTime(new Date("2026-07-01T04:05:00Z")), "1 juillet 2026 à 0 h 05");
  });
});
