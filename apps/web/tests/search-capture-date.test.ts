import assert from "node:assert/strict";
import test from "node:test";
import { captureMonthDays, formatCaptureDay, searchCaptureMonth } from "../lib/search-capture-date";

test("month searches include the entire capture month", () => {
  assert.deepEqual(searchCaptureMonth("November 2025"), {
    label: "November 2025",
    range: { field: "taken", from: "2025-11-01", to: "2025-11-30" },
  });
  assert.equal(searchCaptureMonth("feb. 2024")?.range.to, "2024-02-29");
  assert.equal(searchCaptureMonth("December 2025")?.range.to, "2025-12-31");
  assert.equal(searchCaptureMonth("camping November 2025"), null);
});

test("the month timeline lists every calendar day from newest to oldest", () => {
  const october = captureMonthDays("2021-10-31");
  assert.equal(october.length, 31);
  assert.deepEqual(october.slice(0, 4), ["2021-10-31", "2021-10-30", "2021-10-29", "2021-10-28"]);
  assert.deepEqual(october.slice(-2), ["2021-10-02", "2021-10-01"]);
  assert.equal(formatCaptureDay(october[0]), "October 31, 2021");
  assert.equal(captureMonthDays("2024-02-29").length, 29);
  assert.equal(captureMonthDays("2025-02-28").length, 28);
});
