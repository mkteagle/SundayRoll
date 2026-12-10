import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogRequest, isR2ThumbnailRedirect } from "../lib/backend-url";

test("catalog routing sends account, library, and quick search requests to Vercel", () => {
  assert.equal(catalogRequest("POST", "auth/social/exchange", new URLSearchParams()), true);
  assert.equal(catalogRequest("GET", "library/photos", new URLSearchParams()), true);
  assert.equal(catalogRequest("GET", "albums/album-id/concert", new URLSearchParams()), true);
  assert.equal(catalogRequest("GET", "ugreen/together", new URLSearchParams()), true);
  assert.equal(catalogRequest("GET", "ugreen/people/person-id", new URLSearchParams()), true);
  assert.equal(catalogRequest("PUT", "ugreen/people/person-id/birthday", new URLSearchParams()), true);
  assert.equal(catalogRequest("GET", "ugreen/people/person-id/birth-story", new URLSearchParams()), true);
  assert.equal(catalogRequest("PUT", "ugreen/people/person-id/birth-story/photos", new URLSearchParams()), true);
  assert.equal(catalogRequest("GET", "birthday-events/suggestions", new URLSearchParams()), true);
  assert.equal(catalogRequest("GET", "birthday-events/people", new URLSearchParams()), true);
  assert.equal(catalogRequest("GET", "birthday-events/anniversaries", new URLSearchParams()), true);
  assert.equal(catalogRequest("POST", "birthday-events", new URLSearchParams()), true);
  assert.equal(catalogRequest("DELETE", "birthday-events/event-id", new URLSearchParams()), true);
  assert.equal(catalogRequest("PUT", "birthday-events/event-id/photos", new URLSearchParams()), true);
  assert.equal(catalogRequest("GET", "library/junk-settings", new URLSearchParams()), true);
  assert.equal(catalogRequest("PATCH", "library/junk-settings", new URLSearchParams()), true);
  assert.equal(catalogRequest("PUT", "photos/321/keep-in-library", new URLSearchParams()), true);
  assert.equal(catalogRequest("GET", "search", new URLSearchParams("q=bees&mode=quick")), true);
  assert.equal(catalogRequest("GET", "search", new URLSearchParams("q=bees&mode=visual")), false);
});

test("catalog routing keeps originals and alternate image transforms on the NAS", () => {
  for (const query of ["size=o&w=480", "w=2560", "w=480&format=webp", ""]) {
    assert.equal(catalogRequest("GET", "photos/321/image", new URLSearchParams(query)), false);
  }
  assert.equal(catalogRequest("GET", "photos/321/image", new URLSearchParams("w=480")), true);
  assert.equal(catalogRequest("GET", "photos/321/local", new URLSearchParams("variant=thumb")), true);
  assert.equal(catalogRequest("GET", "photos/321/local", new URLSearchParams()), false);
});

test("thumbnail redirects must be signed URLs on the R2 endpoint", () => {
  const host = `${"a".repeat(32)}.r2.cloudflarestorage.com`;
  const key = "kindred-thumbnails/thumbnails/v1/321.jpg";
  assert.equal(isR2ThumbnailRedirect(`https://${host}/${key}?X-Amz-Signature=test`), true);
  assert.equal(isR2ThumbnailRedirect(`https://${host}/${key}`), false);
  assert.equal(isR2ThumbnailRedirect(`https://${host}.example.org/${key}?X-Amz-Signature=test`), false);
  assert.equal(isR2ThumbnailRedirect(`https://${host}/originals/321.jpg?X-Amz-Signature=test`), false);
});

test("routes named pet reads and edits to the catalog", () => {
  const query = new URLSearchParams();
  assert.equal(catalogRequest("GET", "ugreen/pets", query), true);
  assert.equal(catalogRequest("POST", "ugreen/pets", query), true);
  assert.equal(catalogRequest("PATCH", "ugreen/pets/pet-id", query), true);
  assert.equal(catalogRequest("GET", "ugreen/pets/pet-id/photos", query), true);
  assert.equal(catalogRequest("PUT", "ugreen/pets/pet-id/photos", query), true);
  assert.equal(catalogRequest("DELETE", "ugreen/pets/pet-id", query), false);
});
