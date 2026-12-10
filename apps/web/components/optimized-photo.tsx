"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { decodedThumbnail, retainDecodedThumbnail, touchDecodedThumbnail } from "@/lib/decoded-thumbnails";
import {
  fallbackThumbnailUrl,
  forgetThumbnail,
  isViewerImagePending,
  loadedThumbnail,
  rememberThumbnail,
  subscribeToViewerPriority,
  thumbnailUrlIsFresh,
} from "@/lib/image-delivery";
import { thumbUrl } from "@/components/kx/photos";

export type ThumbnailPriority = "visible" | "nearby" | "deferred" | "automatic";

/** Display a bounded thumbnail and retry through the NAS when delivery fails. */
export function OptimizedPhoto({
  photoId, video = false, alt = "", className, thumbnailUrl,
  priority = "automatic", onSettled, thumbnailScope, defer = false,
}: {
  photoId: string;
  video?: boolean;
  alt?: string;
  className?: string;
  thumbnailUrl?: string;
  thumbnailScope?: string;
  defer?: boolean;
  priority?: ThumbnailPriority;
  onSettled?: (id: string) => void;
}) {
  const [failedDirect, setFailedDirect] = useState<string[]>([]);
  const [result, setResult] = useState<{ photoId: string; url: string; loaded: boolean }>();
  const viewerPending = useSyncExternalStore(subscribeToViewerPriority, isViewerImagePending, () => false);
  const virtualized = priority !== "automatic";
  const decodedId = `${thumbnailScope ?? ""}:${photoId}`;
  const [snapshot, setSnapshot] = useState(() => {
    const bitmap = virtualized ? decodedThumbnail(decodedId) : undefined;
    return bitmap && { bitmap, width: bitmap.width, height: bitmap.height };
  });
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawn = useRef(false);

  useLayoutEffect(() => {
    if (!snapshot) return;
    const { bitmap } = snapshot;
    const context = canvas.current?.getContext("2d");
    if (!context || !bitmap.width) {
      setSnapshot(undefined);
      return;
    }
    context.drawImage(bitmap, 0, 0);
    drawn.current = true;
    touchDecodedThumbnail(decodedId, bitmap);
  }, [snapshot, decodedId]);

  useEffect(() => {
    if (snapshot && drawn.current) onSettled?.(photoId);
  }, [snapshot, onSettled, photoId]);

  if (snapshot) {
    return <span className="kx-photo-thumbnail" data-state="loaded">
      <canvas ref={canvas} width={snapshot.width} height={snapshot.height} className={className}
        role={alt ? "img" : undefined} aria-label={alt || undefined} aria-hidden={!alt} />
    </span>;
  }

  const base = thumbUrl({ photo_id: photoId, media_kind: video ? "video" : "photo" });
  const fallback = thumbnailScope ? `${base}&preview=gallery&scope=${encodeURIComponent(thumbnailScope)}` : base;
  const cacheId = virtualized ? decodedId : photoId;
  // The gallery's session-scoped key stays the same when a page gets a new signature.
  const requestKey = virtualized ? fallback : thumbnailUrl;
  const remembered = loadedThumbnail(cacheId, requestKey);
  const preferred = [remembered, thumbnailUrl]
    .find(url => url && !failedDirect.includes(url) && thumbnailUrlIsFresh(url));
  const displayed = result?.photoId === photoId && result.loaded ? result.url : undefined;
  const nasFallback = fallbackThumbnailUrl(photoId, video);
  const url = displayed ?? preferred ?? (failedDirect.includes(fallback) ? nasFallback : fallback);
  const resolved = result?.photoId === photoId && result.url === url;
  const loaded = resolved && result.loaded;
  const unavailable = resolved && !result.loaded;
  const wasLoaded = loaded || (!unavailable && remembered === url);
  const request = wasLoaded || (!defer && !viewerPending && priority !== "deferred");
  const state = wasLoaded ? "loaded" : unavailable ? "unavailable" : "loading";

  return (
    <span className="kx-photo-thumbnail" data-state={state}>
      {!wasLoaded && (
        <span className="kx-photo-thumbnail-placeholder" aria-hidden="true"
          title={unavailable ? "Thumbnail unavailable" : undefined}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="m3 16 5-5 4 4 3-3 6 6" />
            <circle cx="15.5" cy="8.5" r="1" />
          </svg>
          {unavailable && <span className="kx-thumbnail-unavailable">Thumbnail unavailable</span>}
        </span>
      )}
      {request && !unavailable && (
        <img key={url} src={url} alt={alt} className={className}
          loading={priority === "automatic" ? "lazy" : "eager"}
          fetchPriority={priority === "visible" ? "high" : priority === "nearby" ? "low" : "auto"}
          decoding="async" draggable={false} referrerPolicy={url !== fallback ? "no-referrer" : undefined}
          onLoad={(event) => {
            if (virtualized) void retainDecodedThumbnail(decodedId, event.currentTarget);
            rememberThumbnail(cacheId, requestKey || fallback, url);
            setResult({ photoId, url, loaded: true });
            onSettled?.(photoId);
          }}
          onError={() => {
            forgetThumbnail(cacheId, url);
            if (url !== nasFallback) {
              setFailedDirect(failed => [...failed, url]);
              setResult(current => current?.url === url ? undefined : current);
            }
            else {
              setResult({ photoId, url, loaded: false });
              onSettled?.(photoId);
            }
          }} />
      )}
    </span>
  );
}
