import assert from "node:assert/strict";
import test from "node:test";
import { eventCategories, eventCategoryURL } from "../components/kx/album-card";
import { categorySections, featuredEventLinks, getCategorySection } from "../lib/category-navigation";

test("the Categories hub has five sections and keeps collection links under their new groups", () => {
  assert.deepEqual(categorySections.map(section => section.title), [
    "Events", "People & pets", "Places", "Photos & videos", "Things",
  ]);
  assert.deepEqual(categorySections.flatMap(section => section.links.map(link => link.href)), [
    "/people", "/animals", "/together", "/locations", "/landmarks",
    "/favorites", "/videos", "/live-photos", "/gallery/professional", "/objects", "/vehicles", "/colors",
  ]);
  for (const section of categorySections.filter(section => section.id !== "events")) {
    assert.equal(getCategorySection(section.id), section);
  }
  assert.equal(getCategorySection("events"), undefined);
  assert.equal(getCategorySection("unknown"), undefined);
});

test("featured shortcuts point to the existing Events archive and filters", () => {
  const allEvents = Object.keys(eventCategories).map(eventCategoryURL);
  assert.equal(categorySections[0].href, "/albums/events");
  assert.equal(featuredEventLinks.length, 3);
  for (const shortcut of featuredEventLinks) assert.ok(allEvents.includes(shortcut.href));
});
