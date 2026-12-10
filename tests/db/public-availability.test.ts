import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeBooking, makeTrailer, setupDatabase } from "./harness";
import { hasConflict, searchAvailability } from "@/lib/availability";
import { loadFleetAndHeld } from "@/lib/public-availability-db";
import { freeTrailerIds, nightlyFree } from "@/lib/public-availability";

setupDatabase();

describe("the public calendar's data", () => {
  it("counts the bookings that hold a trailer, and nothing else", async () => {
    const trailer = await makeTrailer({ size: "6x12" });
    for (const [status, start] of [
      ["confirmed", "2099-03-01"],
      ["in_progress", "2099-03-05"],
      ["completed", "2099-03-09"],
      ["pending", "2099-03-13"],
      ["cancelled", "2099-03-17"],
    ] as const) {
      await makeBooking({ trailer, status, start, end: start.replace(/\d\d$/, (d) => String(Number(d) + 2).padStart(2, "0")) });
    }

    const { fleet, held } = await loadFleetAndHeld("2099-03-01", "2099-04-01");

    assert.deepEqual(fleet, [{ id: trailer.id, size: "6x12" }]);
    assert.deepEqual(
      held.map((range) => [range.start, range.end]).sort(),
      [
        ["2099-03-01", "2099-03-03"],
        ["2099-03-05", "2099-03-07"],
        ["2099-03-09", "2099-03-11"],
      ],
    );
    assert.deepEqual(Object.keys(held[0]).sort(), ["end", "start", "trailerId"], "nothing about the client");
  });

  it("leaves out trailers in maintenance or retired, and bookings outside the range", async () => {
    await makeTrailer({ size: "5x10", status: "maintenance" });
    await makeTrailer({ size: "5x10", status: "retired" });
    const ok = await makeTrailer({ size: "5x10" });
    await makeBooking({ trailer: ok, start: "2099-06-01", end: "2099-06-04", status: "confirmed" });

    const { fleet, held } = await loadFleetAndHeld("2099-03-01", "2099-04-01");

    assert.deepEqual(fleet.map((t) => t.id), [ok.id]);
    assert.deepEqual(held, []);
    assert.equal(nightlyFree(fleet, held, "2099-03-01", 3)["5x10"], "111");
  });

  it("agrees with the booking flow's own check, trailer by trailer, over every period of a month", async () => {
    const a = await makeTrailer({ size: "6x12" });
    const b = await makeTrailer({ size: "6x12" });
    await makeBooking({ trailer: a, start: "2099-05-04", end: "2099-05-09", status: "confirmed" });
    await makeBooking({ trailer: a, start: "2099-05-15", end: "2099-05-17", status: "confirmed" });
    await makeBooking({ trailer: b, start: "2099-05-09", end: "2099-05-13", status: "confirmed" });
    await makeBooking({ trailer: b, start: "2099-05-20", end: "2099-05-22", status: "pending" });
    const { fleet, held } = await loadFleetAndHeld("2099-05-01", "2099-06-01");

    for (let from = 1; from <= 28; from++) {
      for (let to = from + 1; to <= Math.min(from + 9, 31); to++) {
        const start = `2099-05-${String(from).padStart(2, "0")}`;
        const end = `2099-05-${String(to).padStart(2, "0")}`;
        const expected = [];
        for (const id of [a.id, b.id]) if (!(await hasConflict(id, start, end))) expected.push(id);
        assert.deepEqual(freeTrailerIds("6x12", fleet, held, start, end).sort(), expected.sort(), `${start} -> ${end}`);
      }
    }
  });

  it("offers a period only when one trailer is free all through it, the booking flow too", async () => {
    const a = await makeTrailer({ size: "6x12" });
    const b = await makeTrailer({ size: "6x12" });
    await makeBooking({ trailer: a, start: "2099-07-10", end: "2099-07-15", status: "confirmed" });
    await makeBooking({ trailer: b, start: "2099-07-15", end: "2099-07-20", status: "confirmed" });
    const { fleet, held } = await loadFleetAndHeld("2099-07-01", "2099-08-01");

    assert.deepEqual(freeTrailerIds("6x12", fleet, held, "2099-07-08", "2099-07-18"), []);
    const flow = await searchAvailability({ size: "6x12", dateRangeType: "fixed", start: "2099-07-08", end: "2099-07-18", flexWindowDays: 0 });
    assert.deepEqual(flow, [], "the booking flow refuses the same period");
    const ok = await searchAvailability({ size: "6x12", dateRangeType: "fixed", start: "2099-07-15", end: "2099-07-17", flexWindowDays: 0 });
    assert.deepEqual(ok.map((c) => c.trailerId), [a.id]);
    assert.deepEqual(freeTrailerIds("6x12", fleet, held, "2099-07-15", "2099-07-17"), [a.id]);
  });
});
