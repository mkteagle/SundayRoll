interface Point {
  x: number;
  y: number;
}

export interface PhotoView extends Point {
  zoom: number;
}

export interface PhotoFrame {
  width: number;
  height: number;
  photoWidth: number;
  photoHeight: number;
}

export const FIT_PHOTO_VIEW: PhotoView = { x: 0, y: 0, zoom: 1 };
const MAX_ZOOM = 4;

function limit(value: number, bound: number) {
  return bound === 0 ? 0 : Math.max(-bound, Math.min(bound, value));
}

export function constrainPhotoView(view: PhotoView, frame: PhotoFrame): PhotoView {
  if (view.zoom <= 1) return FIT_PHOTO_VIEW;
  const maxX = Math.max(0, (frame.photoWidth * view.zoom - frame.width) / 2);
  const maxY = Math.max(0, (frame.photoHeight * view.zoom - frame.height) / 2);
  return { zoom: view.zoom, x: limit(view.x, maxX), y: limit(view.y, maxY) };
}

export function stepPhotoZoom(zoom: number) {
  return zoom >= MAX_ZOOM ? 1 : Math.min(MAX_ZOOM, zoom * 2);
}

export function wheelPhotoView(
  view: PhotoView,
  wheel: Pick<WheelEvent, "ctrlKey" | "deltaMode" | "deltaX" | "deltaY">,
  frame: PhotoFrame,
  anchor: Point,
): PhotoView {
  // Browsers send trackpad pinch as a wheel event with Ctrl held.
  const units = wheel.deltaMode === 1 ? 16 : 1;
  const dx = wheel.deltaX * (wheel.deltaMode === 2 ? frame.width : units);
  const dy = wheel.deltaY * (wheel.deltaMode === 2 ? frame.height : units);
  if (!wheel.ctrlKey) {
    if (view.zoom === 1) return view;
    return constrainPhotoView({
      zoom: view.zoom,
      x: view.x - dx,
      y: view.y - dy,
    }, frame);
  }

  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom * Math.exp(-dy / 100)));
  const ratio = zoom / view.zoom;
  return constrainPhotoView({
    zoom,
    x: anchor.x + (view.x - anchor.x) * ratio,
    y: anchor.y + (view.y - anchor.y) * ratio,
  }, frame);
}
