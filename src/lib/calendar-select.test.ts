import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_SELECTION, canReturnOn, dayState, isNightFree, monthWeeks, pick, shiftMonth } from "@/lib/calendar-select";
import type { CalendarData } from "@/lib/calendar-select";

// 10 nights from 2029-03-08: the nights of the 11th and 12th are taken, today is the 9th.
//                 8th 9th 10th 11th 12th 13th 14th 15th 16th 17th
const data: CalendarData = { today: "2029-03-09", from: "2029-03-08", free: "1110011111" };

describe("choosing a period on the calendar", () => {
  it("knows which nights are free, never a past one", () => {
    assert.equal(isNightFree(data, "2029-03-08"), false, "past, even if free");
    assert.equal(isNightFree(data, "2029-03-10"), true);
    assert.equal(isNightFree(data, "2029-03-11"), false);
    assert.equal(isNightFree(data, "2029-03-18"), false, "beyond what is known");
    assert.equal(isNightFree(data, "2029-03-01"), false, "before what is known");
  });

  it("lets a rental end the morning of a booked day, but not run through one", () => {
    assert.equal(canReturnOn(data, "2029-03-09", "2029-03-11"), true, "nights of the 9th and 10th are free");
    assert.equal(canReturnOn(data, "2029-03-09", "2029-03-12"), false, "the night of the 11th is taken");
    assert.equal(canReturnOn(data, "2029-03-13", "2029-03-13"), false, "at least one night");
    assert.equal(canReturnOn(data, "2029-03-13", "2029-03-17"), true);
  });

  it("takes a pickup date, then a return date, and starts over after that", () => {
    let { selection, hint } = pick(data, EMPTY_SELECTION, "2029-03-13");
    assert.deepEqual(selection, { pickup: "2029-03-13", ret: null });
    assert.equal(hint, null);
    ({ selection, hint } = pick(data, selection, "2029-03-16"));
    assert.deepEqual(selection, { pickup: "2029-03-13", ret: "2029-03-16" });
    ({ selection } = pick(data, selection, "2029-03-14"));
    assert.deepEqual(selection, { pickup: "2029-03-14", ret: null }, "a click after a full choice starts a new one");
  });

  it("refuses a past date, a taken night as pickup and a period that runs through a booking, saying why", () => {
    assert.match(pick(data, EMPTY_SELECTION, "2029-03-08").hint ?? "", /passée/);
    assert.match(pick(data, EMPTY_SELECTION, "2029-03-11").hint ?? "", /pas disponible/);
    const withPickup = { pickup: "2029-03-10", ret: null };
    const refused = pick(data, withPickup, "2029-03-14");
    assert.deepEqual(refused.selection, withPickup, "the pickup stays");
    assert.match(refused.hint ?? "", /journées indisponibles/);
  });

  it("moves the pickup to an earlier day, and clears it when it is clicked again", () => {
    const withPickup = { pickup: "2029-03-14", ret: null };
    assert.deepEqual(pick(data, withPickup, "2029-03-13").selection, { pickup: "2029-03-13", ret: null });
    assert.deepEqual(pick(data, withPickup, "2029-03-14").selection, EMPTY_SELECTION);
  });

  it("describes each day for the grid", () => {
    const withPickup = { pickup: "2029-03-10", ret: null };
    assert.equal(dayState(data, EMPTY_SELECTION, "2029-03-08"), "past");
    assert.equal(dayState(data, EMPTY_SELECTION, "2029-03-11"), "unavailable");
    assert.equal(dayState(data, EMPTY_SELECTION, "2029-03-14"), "available");
    assert.equal(dayState(data, withPickup, "2029-03-10"), "pickup");
    assert.equal(dayState(data, withPickup, "2029-03-11"), "return-only", "taken night, but a possible return day");
    assert.equal(dayState(data, withPickup, "2029-03-12"), "unavailable");
    assert.equal(dayState(data, withPickup, "2029-03-14"), "unreachable");
    const chosen = { pickup: "2029-03-13", ret: "2029-03-16" };
    assert.equal(dayState(data, chosen, "2029-03-14"), "range");
    assert.equal(dayState(data, chosen, "2029-03-16"), "return");
  });

  it("builds the weeks of a month, Monday first, with empty cells around", () => {
    const weeks = monthWeeks(2029, 3); // 1 March 2029 is a Thursday
    assert.deepEqual(weeks[0], [null, null, null, "2029-03-01", "2029-03-02", "2029-03-03", "2029-03-04"]);
    assert.equal(weeks.length, 5);
    assert.deepEqual(weeks.at(-1)?.slice(0, 4), ["2029-03-26", "2029-03-27", "2029-03-28", "2029-03-29"]);
    assert.equal(weeks.at(-1)?.[4], "2029-03-30");
    assert.equal(weeks.at(-1)?.[6], null);
    assert.ok(weeks.every((week) => week.length === 7));
    assert.equal(monthWeeks(2029, 2).flat().filter(Boolean).length, 28);
  });

  it("moves from one month to another, across a year", () => {
    assert.deepEqual(shiftMonth(2029, 12, 1), { year: 2030, month: 1 });
    assert.deepEqual(shiftMonth(2029, 1, -1), { year: 2028, month: 12 });
    assert.deepEqual(shiftMonth(2029, 3, 13), { year: 2030, month: 4 });
  });
});
