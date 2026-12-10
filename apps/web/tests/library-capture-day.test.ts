import assert from "node:assert/strict";
import test from "node:test";
import { groupByDay, type LibraryPhoto } from "../components/kx/photos";

test("gallery headings preserve catalog dates on either side of UTC midnight", () => {
  const originalTimezone = process.env.TZ;
  process.env.TZ = "America/Denver";
  try {
    const photo: LibraryPhoto = {
      photo_id: "session-photo",
      photo_title: "Family portraits",
      date_taken: "2025-10-12T00:00:00+00:00",
      media_kind: "photo",
      duration_seconds: null,
    };
    const photos = [photo, { ...photo, photo_id: "second", date_taken: "2025-10-12 16:00:00" },
      { ...photo, photo_id: "undated", date_taken: null }];
    const sections = groupByDay(photos);
    assert.deepEqual(sections.map(({ key, photos }) => [key, photos.length]), [["2025-10-12", 2], ["undated", 1]]);
    assert.match(sections[0].label, /^Sunday, 12 October/);
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
});
