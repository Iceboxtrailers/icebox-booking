import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeTaxBreakdown, computeTotalCents } from "@/lib/pricing";
import { DEPOSIT_AMOUNT_CENTS } from "@/lib/constants";
import { freeTrailerIds, nextAvailableStart, nightlyFree, quoteFor, trailerIsFree } from "@/lib/public-availability";
import type { FleetTrailer, HeldRange } from "@/lib/public-availability";

const fleet: FleetTrailer[] = [
  { id: "a", size: "6x12" },
  { id: "b", size: "6x12" },
  { id: "c", size: "5x10" },
];

describe("public availability", () => {
  it("is free when nothing holds the trailer, and holds it up to the morning of the return date", () => {
    const held: HeldRange[] = [{ trailerId: "a", start: "2029-03-10", end: "2029-03-15" }];
    assert.equal(trailerIsFree("a", held, "2029-03-01", "2029-03-10"), true, "back the morning it is picked up");
    assert.equal(trailerIsFree("a", held, "2029-03-15", "2029-03-18"), true, "leaves the day it comes back");
    assert.equal(trailerIsFree("a", held, "2029-03-14", "2029-03-16"), false);
    assert.equal(trailerIsFree("a", held, "2029-03-08", "2029-03-12"), false);
    assert.equal(trailerIsFree("a", held, "2029-03-11", "2029-03-12"), false, "inside the booking");
    assert.equal(trailerIsFree("b", held, "2029-03-11", "2029-03-12"), true, "another trailer");
  });

  it("needs ONE trailer free for the whole period, not one at the start and another at the end", () => {
    const held: HeldRange[] = [
      { trailerId: "a", start: "2029-03-10", end: "2029-03-15" },
      { trailerId: "b", start: "2029-03-15", end: "2029-03-20" },
    ];
    assert.deepEqual(freeTrailerIds("6x12", fleet, held, "2029-03-08", "2029-03-18"), []);
    assert.deepEqual(freeTrailerIds("6x12", fleet, held, "2029-03-15", "2029-03-17"), ["a"]);
    assert.deepEqual(freeTrailerIds("6x12", fleet, held, "2029-03-01", "2029-03-05"), ["a", "b"]);
    assert.deepEqual(freeTrailerIds("5x10", fleet, held, "2029-03-08", "2029-03-18"), ["c"], "another model is not affected");
  });

  it("marks each night of a range that crosses two months, per model", () => {
    const held: HeldRange[] = [
      { trailerId: "a", start: "2029-03-30", end: "2029-04-03" },
      { trailerId: "b", start: "2029-04-01", end: "2029-04-05" },
      { trailerId: "c", start: "2029-03-31", end: "2029-04-02" },
    ];
    const free = nightlyFree(fleet, held, "2029-03-29", 8);
    // nights: 29/3 30/3 31/3 1/4 2/4 3/4 4/4 5/4
    assert.equal(free["6x12"], "11100111", "both 6x12 are held the nights of 1 and 2 April; a is back on the 3rd");
    assert.equal(free["5x10"], "11001111");
  });

  it("says no night is free for a model that has no trailer on offer", () => {
    const free = nightlyFree([{ id: "c", size: "5x10" }], [], "2029-03-01", 3);
    assert.equal(free["6x12"], "000");
    assert.equal(free["5x10"], "111");
  });

  it("finds the nearest start for the same number of nights", () => {
    const held: HeldRange[] = [
      { trailerId: "a", start: "2029-03-10", end: "2029-03-15" },
      { trailerId: "b", start: "2029-03-12", end: "2029-03-20" },
    ];
    assert.equal(nextAvailableStart("6x12", fleet, held, 4, "2029-03-09"), "2029-03-15", "a is back on the 15th");
    assert.equal(nextAvailableStart("6x12", fleet, held, 8, "2029-03-09"), "2029-03-15", "and stays free after");
    assert.equal(nextAvailableStart("6x12", fleet, held, 4, "2029-03-01"), "2029-03-01");
    assert.equal(nextAvailableStart("6x12", [], held, 4, "2029-03-01"), null, "no trailer of that model at all");
  });

  it("prices a period with the booking flow's own engine, taxes apart and the deposit separate", () => {
    const quote = quoteFor("6x12", "2029-03-05", "2029-04-19");
    const rental = computeTotalCents("6x12", "2029-03-05", "2029-04-19");
    const tax = computeTaxBreakdown(rental);
    assert.deepEqual(quote, {
      size: "6x12",
      nights: 45,
      rentalCents: rental,
      gstCents: tax.gstCents,
      qstCents: tax.qstCents,
      totalCents: tax.totalWithTaxCents,
      depositCents: DEPOSIT_AMOUNT_CENTS,
    });
    assert.equal(quote.totalCents, quote.rentalCents + quote.gstCents + quote.qstCents, "the deposit is not in the total");
    assert.equal(quote.rentalCents, 199643, "45 nights of a 6x12: the long-stay rate");
  });
});
