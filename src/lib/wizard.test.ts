import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ALL_WIZARD_SEGMENTS, DOCUMENTS_STEP_ENABLED, SEGMENT_AFTER_AVAILABILITY, WIZARD_SEGMENTS, WIZARD_STEPS, stepIndexForSegment } from "./wizard";

describe("wizard steps", () => {
  it("has one label per page, plus the account step before the booking exists", () => {
    assert.equal(WIZARD_STEPS.length, WIZARD_SEGMENTS.length + 1);
  });

  it("numbers the pages 1.. in the order of the steps shown", () => {
    WIZARD_SEGMENTS.forEach((segment, i) => assert.equal(stepIndexForSegment(segment), i + 1));
  });

  it("goes from availability to the next step that is shown", () => {
    assert.ok(WIZARD_SEGMENTS.includes(SEGMENT_AFTER_AVAILABILITY));
    const after = WIZARD_SEGMENTS[WIZARD_SEGMENTS.indexOf("disponibilites") + 1];
    assert.equal(SEGMENT_AFTER_AVAILABILITY, after);
  });

  it("keeps the documents page known to the traffic report even when the step is switched off", () => {
    assert.ok(ALL_WIZARD_SEGMENTS.includes("documents"));
    assert.equal(WIZARD_SEGMENTS.includes("documents"), DOCUMENTS_STEP_ENABLED);
    assert.equal(WIZARD_STEPS.includes("Documents"), DOCUMENTS_STEP_ENABLED);
  });
});
