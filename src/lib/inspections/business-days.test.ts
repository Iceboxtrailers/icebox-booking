import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addWorkingDays, isWorkingDay, quebecHolidays, workingDaysDeadline } from "@/lib/inspections/business-days";

describe("working days in Québec", () => {
  it("knows the statutory holidays", () => {
    assert.deepEqual(quebecHolidays(2026), [
      "2026-01-01",
      "2026-04-03",
      "2026-04-06",
      "2026-05-18",
      "2026-06-24",
      "2026-07-01",
      "2026-09-07",
      "2026-10-12",
      "2026-12-25",
    ]);
    assert.deepEqual(quebecHolidays(2027), [
      "2027-01-01",
      "2027-03-26",
      "2027-03-29",
      "2027-05-24",
      "2027-06-24",
      "2027-07-01",
      "2027-09-06",
      "2027-10-11",
      "2027-12-25",
    ]);
  });

  it("moves the Fête nationale and Canada Day to the Monday when they fall on a Sunday", () => {
    const holidays = quebecHolidays(2029);
    assert.ok(holidays.includes("2029-06-25") && !holidays.includes("2029-06-24"));
    assert.ok(holidays.includes("2029-07-02") && !holidays.includes("2029-07-01"));
  });

  it("skips weekends and holidays", () => {
    assert.equal(isWorkingDay("2026-12-19"), false, "Saturday");
    assert.equal(isWorkingDay("2026-12-25"), false, "Christmas");
    assert.equal(isWorkingDay("2026-12-28"), true);
    assert.equal(addWorkingDays("2026-12-16", 2), "2026-12-18", "Wednesday + 2 = Friday");
    assert.equal(addWorkingDays("2026-12-18", 2), "2026-12-22", "Friday + 2 = Tuesday");
    assert.equal(addWorkingDays("2026-12-24", 2), "2026-12-29", "over Christmas");
    assert.equal(addWorkingDays("2027-03-25", 1), "2027-03-30", "over Easter");
  });

  it("ends a delay at 23:59:59 in Québec, winter and summer", () => {
    assert.equal(workingDaysDeadline(2, new Date("2026-12-18T20:00:00Z")).toISOString(), "2026-12-23T04:59:59.000Z");
    assert.equal(workingDaysDeadline(2, new Date("2026-12-19T03:30:00Z")).toISOString(), "2026-12-23T04:59:59.000Z", "22 h 30 on Friday is still Friday");
    assert.equal(workingDaysDeadline(2, new Date("2026-07-03T14:00:00Z")).toISOString(), "2026-07-08T03:59:59.000Z");
  });
});
