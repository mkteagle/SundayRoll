import assert from "node:assert/strict";
import test from "node:test";
import { FIT_PHOTO_VIEW, stepPhotoZoom, wheelPhotoView } from "../lib/photo-view";

const frame = { width: 800, height: 600, photoWidth: 720, photoHeight: 480 };
const center = { x: 0, y: 0 };
const scroll = { ctrlKey: false, deltaMode: 0, deltaX: 50, deltaY: -60 };

test("a trackpad scroll pans both axes without changing the zoom", () => {
  assert.deepEqual(wheelPhotoView(FIT_PHOTO_VIEW, scroll, frame, center), FIT_PHOTO_VIEW);
  assert.deepEqual(wheelPhotoView({ ...center, zoom: 2 }, scroll, frame, center), { x: -50, y: 60, zoom: 2 });
});

test("panning stops at the photo edge, including for a narrow portrait", () => {
  const portrait = { ...frame, photoWidth: 240, photoHeight: 480 };
  assert.deepEqual(wheelPhotoView({ ...center, zoom: 2 }, { ...scroll, deltaY: -400 }, portrait, center), {
    x: 0, y: 180, zoom: 2,
  });
});

test("pinching zooms around the cursor and returning to fit clears the pan", () => {
  const pinch = { ctrlKey: true, deltaMode: 0, deltaX: 0, deltaY: -100 * Math.log(2) };
  const anchor = { x: 120, y: -70 };
  const view = wheelPhotoView(FIT_PHOTO_VIEW, pinch, frame, anchor);
  assert.deepEqual(view, { zoom: 2, x: -120, y: 70 });
  assert.deepEqual(wheelPhotoView(view, { ...pinch, deltaY: -pinch.deltaY }, frame, anchor), FIT_PHOTO_VIEW);
  assert.equal(stepPhotoZoom(3), 4);
  assert.equal(stepPhotoZoom(4), 1);
});
