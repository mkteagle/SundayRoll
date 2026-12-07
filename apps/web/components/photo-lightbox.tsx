"use client";

import React, {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useUser } from "@/lib/use-user";
import { JUNK_LABELS, refreshLibraryVisibility, type JunkReason } from "@/lib/library-junk";
import { BACKEND, fmt } from "@/lib/constants";
import { useFavorites } from "@/components/kx/favorites";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { loadedThumbnail, prefetchImage, setViewerImagePending, viewerImageUrl } from "@/lib/image-delivery";
import { constrainPhotoView, FIT_PHOTO_VIEW, stepPhotoZoom, wheelPhotoView, type PhotoFrame } from "@/lib/photo-view";
import { ChevronLeftIcon, CloseIcon, HeartIcon } from "@/components/kx/icons";

const VideoGifDialog = lazy(() => import("./video-gif-dialog"));

/* ── Types ──────────────────────────────────────────────────────────── */

export interface LightboxPhoto {
  photo_id: string;
  thumb_url: string;
  thumbnail_url?: string;
  flickr_url?: string;
  photo_url?: string;
  photo_title?: string;
  date_taken?: string | null;
  /** "video" swaps the still image for a real player. */
  media_kind?: "photo" | "video";
  duration_seconds?: number | null;
  junk_reason?: JunkReason | null;
}

interface LightboxState {
  open: boolean;
  photoId: string | null;
  photos: LightboxPhoto[];
  index: number;
}

interface LightboxContextValue {
  openLightbox: (photoId: string, photos: LightboxPhoto[]) => void;
  closeLightbox: () => void;
}

interface PhotoMetadata {
  photo_id: string;
  uploaded_by?: string | null;
  date_taken?: string | null;
  latitude?: number;
  longitude?: number;
  location_name?: string;
  camera_make?: string;
  camera_model?: string;
  lens?: string;
  focal_length?: string;
  aperture?: string;
  shutter_speed?: string;
  iso?: number;
  width?: number;
  height?: number;
  tags?: string;
}

interface PhotoDetection {
  id: string;
  category: string;
  subtype: string;
  det_score: number;
  chip: string;
  cluster_id: string | null;
  cluster_label: string | null;
}

interface PhotoDetectionsResponse {
  photo_id: string;
  photo_url: string;
  thumb_url: string;
  flickr_url: string;
  photo_title: string;
  detections: PhotoDetection[];
}

/* ── Context ────────────────────────────────────────────────────────── */

const LightboxContext = createContext<LightboxContextValue>({
  openLightbox: () => {},
  closeLightbox: () => {},
});

export function useLightbox() {
  return useContext(LightboxContext);
}

/* ── Provider ───────────────────────────────────────────────────────── */

export function LightboxProvider({ children }: { children: React.ReactNode }) {
  const searchParams = useSearchParams();
  const [state, setState] = useState<LightboxState>({
    open: false,
    photoId: null,
    photos: [],
    index: 0,
  });

  // Sync from URL query param on mount
  useEffect(() => {
    const paramId = searchParams.get("photo");
    if (paramId && !state.open) {
      setState((s) => ({
        ...s,
        open: true,
        photoId: paramId,
        index: s.photos.findIndex((p) => p.photo_id === paramId),
      }));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openLightbox = useCallback(
    (photoId: string, photos: LightboxPhoto[]) => {
      const idx = photos.findIndex((p) => p.photo_id === photoId);
      setState({
        open: true,
        photoId,
        photos,
        index: idx >= 0 ? idx : 0,
      });
      // Push query param for shareability
      const url = new URL(window.location.href);
      url.searchParams.set("photo", photoId);
      window.history.pushState({}, "", url.toString());
    },
    []
  );

  const closeLightbox = useCallback(() => {
    setState({ open: false, photoId: null, photos: [], index: 0 });
    // Remove query param
    const url = new URL(window.location.href);
    url.searchParams.delete("photo");
    window.history.pushState({}, "", url.toString());
  }, []);

  const goTo = useCallback(
    (newIndex: number) => {
      const photos = state.photos;
      if (newIndex < 0 || newIndex >= photos.length) return;
      const photo = photos[newIndex];
      setState((s) => ({
        ...s,
        photoId: photo.photo_id,
        index: newIndex,
      }));
      const url = new URL(window.location.href);
      url.searchParams.set("photo", photo.photo_id);
      window.history.replaceState({}, "", url.toString());
    },
    [state.photos]
  );

  // Handle browser back button
  useEffect(() => {
    const handlePop = () => {
      const url = new URL(window.location.href);
      const paramId = url.searchParams.get("photo");
      if (!paramId) {
        setState({ open: false, photoId: null, photos: [], index: 0 });
      }
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  return (
    <LightboxContext.Provider value={{ openLightbox, closeLightbox }}>
      {children}
      {state.open && state.photoId && (
        <PhotoLightboxOverlay
          photoId={state.photoId}
          photos={state.photos}
          index={state.index}
          onClose={closeLightbox}
          onGoTo={goTo}
        />
      )}
    </LightboxContext.Provider>
  );
}

/* ── Lightbox Overlay ───────────────────────────────────────────────── */

function measurePhotoFrame(stage: HTMLDivElement): PhotoFrame | null {
  const photo = stage.querySelector<HTMLImageElement>(".lb-main-image.is-loaded")
    ?? stage.querySelector<HTMLImageElement>(".lb-placeholder");
  if (!photo?.naturalWidth || !photo.naturalHeight || !stage.parentElement) return null;
  const fit = Math.min(stage.clientWidth / photo.naturalWidth, stage.clientHeight / photo.naturalHeight);
  return {
    width: stage.parentElement.clientWidth,
    height: stage.parentElement.clientHeight,
    photoWidth: photo.naturalWidth * fit,
    photoHeight: photo.naturalHeight * fit,
  };
}

function PhotoLightboxOverlay({
  photoId,
  photos,
  index,
  onClose,
  onGoTo,
}: {
  photoId: string;
  photos: LightboxPhoto[];
  index: number;
  onClose: () => void;
  onGoTo: (idx: number) => void;
}) {
  const { isAdmin } = useUser();
  const { isFavorite, toggle: toggleFavorite } = useFavorites();
  const favorited = isFavorite(photoId);
  const [infoOpen, setInfoOpen] = useState(false);
  const [photoView, setPhotoView] = useState(FIT_PHOTO_VIEW);
  const { zoom } = photoView;
  const zoomed = zoom > 1;
  const [dragging, setDragging] = useState(false);
  const photoStageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: number; x: number; y: number; startX: number; startY: number; frame: PhotoFrame | null } | null>(null);
  const suppressPhotoClick = useRef(false);
  const [mediaResult, setMediaResult] = useState<{ url: string; loaded: boolean }>();
  const [detailResult, setDetailResult] = useState<{ photoId: string; loaded: boolean }>();
  const [retry, setRetry] = useState<{ photoId: string; attempt: number }>();
  const [moreOpen, setMoreOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);
  const [gifSelection, setGifSelection] = useState<{ photoId: string; start: number }>();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const infoToggleRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const infoId = useId();
  const thumbStripRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const shareRef = useRef<HTMLDivElement>(null);

  const currentPhoto = photos[index] || null;
  const gifEditor = gifSelection?.photoId === photoId ? gifSelection : undefined;
  const queryClient = useQueryClient();
  const keepPhoto = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`${BACKEND}/photos/${encodeURIComponent(id)}/keep-in-library`, { method: "PUT" });
      if (!response.ok) throw new Error("Couldn’t keep this photo. Try again.");
    },
    onSuccess: () => {
      refreshLibraryVisibility(queryClient);
      onClose();
    },
  });
  const total = photos.length;
  const hasPrev = index > 0;
  const hasNext = index < total - 1;

  const cachedThumb = useMemo(() => loadedThumbnail(photoId), [photoId]);
  const isVideo = currentPhoto?.media_kind === "video";
  const videoUrl = `${BACKEND}/photos/${photoId}/local?variant=original`;
  const posterUrl = `${BACKEND}/photos/${photoId}/local?variant=thumb`;
  const mediaUrl = isVideo ? videoUrl : viewerImageUrl(photoId);
  const attempt = retry?.photoId === photoId ? retry.attempt : 0;
  const requestUrl = attempt ? `${mediaUrl}&retry=${attempt}` : mediaUrl;
  const imageLoaded = mediaResult?.url === requestUrl && mediaResult.loaded;
  const imageError = mediaResult?.url === requestUrl && !mediaResult.loaded;
  const detailLoaded = detailResult?.photoId === photoId && detailResult.loaded;
  const detailRequested = !isVideo && imageLoaded && (zoom > 1 || detailLoaded);
  const prioritizing = (!imageLoaded && !imageError) || (detailRequested && detailResult?.photoId !== photoId);

  useLayoutEffect(() => {
    if (!prioritizing) return;
    setViewerImagePending(true);
    return () => setViewerImagePending(false);
  }, [prioritizing]);

  // Fetch metadata
  const { data: metadata } = useQuery<PhotoMetadata>({
    queryKey: ["photo-metadata", photoId],
    queryFn: ({ signal }) =>
      fetch(`${BACKEND}/photos/${photoId}/metadata`, { signal }).then((r) => {
        if (!r.ok) return null;
        return r.json();
      }),
    enabled: !prioritizing && infoOpen,
    staleTime: 10 * 60 * 1000,
  });

  // Fetch detections (people tags)
  const { data: detections } = useQuery<PhotoDetectionsResponse>({
    queryKey: ["photo-detections-lb", photoId],
    queryFn: ({ signal }) =>
      fetch(`${BACKEND}/photos/${photoId}/detections`, { signal }).then((r) => {
        if (!r.ok) return null;
        return r.json();
      }),
    enabled: !prioritizing && (infoOpen || !currentPhoto?.photo_title),
    staleTime: 10 * 60 * 1000,
  });

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const closeInfo = () => {
    setInfoOpen(false);
    infoToggleRef.current?.focus();
  };

  // Reset state on photo change
  useEffect(() => {
    setPhotoView(FIT_PHOTO_VIEW);
    dragRef.current = null;
    suppressPhotoClick.current = false;
    setDragging(false);
    setRetry(undefined);
    setDetailResult(undefined);
    setMoreOpen(false);
    setShareOpen(false);
    setCopySuccess(false);
    setGifSelection(undefined);
  }, [photoId]);

  // Scroll active thumb into view
  useEffect(() => {
    if (!thumbStripRef.current) return;
    const active = thumbStripRef.current.querySelector(".lb-thumb.is-active");
    if (active) {
      active.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  }, [index]);

  // Close popovers on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
      if (shareRef.current && !shareRef.current.contains(e.target as Node)) setShareOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (gifEditor || e.metaKey || e.ctrlKey || e.altKey) return;
      // Don't capture if a popover input is focused
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      switch (e.key) {
        case "ArrowLeft":
          if (hasPrev) onGoTo(index - 1);
          break;
        case "ArrowRight":
          if (hasNext) onGoTo(index + 1);
          break;
        case "+":
        case "=":
          if (isVideo) break;
          e.preventDefault();
          setPhotoView(view => ({ ...FIT_PHOTO_VIEW, zoom: stepPhotoZoom(view.zoom) }));
          break;
        case "-":
          if (isVideo) break;
          e.preventDefault();
          setPhotoView(view => ({ ...FIT_PHOTO_VIEW, zoom: Math.max(1, view.zoom / 2) }));
          break;
        case "0":
          if (!isVideo) setPhotoView(FIT_PHOTO_VIEW);
          break;
        case "i":
          setInfoOpen((v) => !v);
          break;
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onGoTo, index, hasPrev, hasNext, gifEditor, isVideo]);

  useEffect(() => {
    const stage = photoStageRef.current;
    if (!stage || isVideo) return;

    const handleWheel = (event: WheelEvent) => {
      if ((!event.ctrlKey && !zoomed) || dragRef.current) return;
      const frame = measurePhotoFrame(stage);
      if (!frame) return;
      event.preventDefault();
      const bounds = stage.getBoundingClientRect();
      const anchor = {
        x: event.clientX - (bounds.left + bounds.width / 2),
        y: event.clientY - (bounds.top + bounds.height / 2),
      };
      setPhotoView(view => wheelPhotoView(view, event, frame, anchor));
    };

    stage.addEventListener("wheel", handleWheel, { passive: false });
    return () => stage.removeEventListener("wheel", handleWheel);
  }, [isVideo, zoomed]);

  function handlePhotoClick() {
    if (suppressPhotoClick.current) {
      suppressPhotoClick.current = false;
      return;
    }
    setPhotoView(view => ({ ...FIT_PHOTO_VIEW, zoom: stepPhotoZoom(view.zoom) }));
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    suppressPhotoClick.current = false;
    dragRef.current = {
      id: event.pointerId, x: photoView.x, y: photoView.y,
      startX: event.clientX, startY: event.clientY,
      frame: zoomed ? measurePhotoFrame(event.currentTarget) : null,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!suppressPhotoClick.current) {
      if (Math.hypot(dx, dy) < 4) return;
      suppressPhotoClick.current = true;
      if (drag.frame) setDragging(true);
    }
    const frame = drag.frame;
    if (frame) setPhotoView(view => constrainPhotoView({ zoom: view.zoom, x: drag.x + dx, y: drag.y + dy }, frame));
  }

  function endPointerDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.id !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
  }

  // Download handler
  const handleDownload = useCallback(() => {
    const url = `${BACKEND}/photos/${photoId}/image?size=o`;
    const a = document.createElement("a");
    a.href = url;
    a.download = currentPhoto?.photo_title || `photo-${photoId}`;
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }, [photoId, currentPhoto]);

  // Copy link
  const handleCopyLink = useCallback(async () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("photo", photoId);
      await navigator.clipboard.writeText(url.toString());
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    } catch {
      /* clipboard API not available */
    }
  }, [photoId]);

  // People detections (cluster-labeled)
  const peopleTags = useMemo(() => {
    if (!detections?.detections) return [];
    return detections.detections.filter(
      (d) => d.category === "people" && d.cluster_label
    );
  }, [detections]);

  // Group all detections by category
  const groupedDetections = useMemo(() => {
    if (!detections?.detections) return {};
    const groups: Record<string, PhotoDetection[]> = {};
    for (const d of detections.detections) {
      if (!groups[d.category]) groups[d.category] = [];
      groups[d.category].push(d);
    }
    return groups;
  }, [detections]);

  const photoTransform = {
    transform: `translate(${photoView.x}px, ${photoView.y}px) scale(${zoom})`,
  };

  useEffect(() => {
    if (!imageLoaded || prioritizing) return;
    const controller = new AbortController();
    for (const offset of [1, -1]) {
      const photo = photos[index + offset];
      if (photo && photo.media_kind !== "video") {
        void prefetchImage(viewerImageUrl(photo.photo_id), controller.signal);
      }
    }
    return () => controller.abort();
  }, [imageLoaded, index, photos, prioritizing]);

  const title = currentPhoto?.photo_title || detections?.photo_title || (isVideo ? "Untitled video" : "Untitled photo");

  return (
    <dialog
      ref={dialogRef}
      className={`kx kx-lightbox${infoOpen ? " has-info" : ""}`}
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        if (shareOpen || moreOpen) {
          setShareOpen(false);
          setMoreOpen(false);
          return;
        }
        onClose();
      }}
    >
      <header className="lb-topbar">
        <button className="lb-close" onClick={onClose} aria-label="Close" title="Back to library">
          <ChevronLeftIcon size={20} />
        </button>
        <div className="lb-heading">
          <h2 id={titleId} className="lb-title">{title}</h2>
          {total > 1 && <span className="lb-counter">{fmt.format(index + 1)} of {fmt.format(total)}</span>}
        </div>
        <div className="lb-actions">
          {/* Share */}
          <div className="lb-action-wrap" ref={shareRef}>
            <button
              className="lb-action-btn"
              onClick={() => { setShareOpen(!shareOpen); setMoreOpen(false); }}
              aria-label="Share"
              aria-expanded={shareOpen}
              title="Share"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
                <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" /><line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
              </svg>
            </button>
            {shareOpen && (
              <div className="lb-popover">
                <button className="lb-popover-row" onClick={handleCopyLink}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                  </svg>
                  {copySuccess ? "Copied!" : "Copy private link"}
                </button>
              </div>
            )}
          </div>

          <button
            className={`lb-action-btn${favorited ? " is-active" : ""}`}
            onClick={() => toggleFavorite(photoId)}
            aria-label="Favorite"
            aria-pressed={favorited}
            title={favorited ? "Remove from favorites" : "Add to favorites"}
          >
            <HeartIcon size={18} filled={favorited} />
          </button>

          {/* Info toggle */}
          <button
            className={`lb-action-btn ${infoOpen ? "is-active" : ""}`}
            ref={infoToggleRef}
            onClick={() => setInfoOpen(!infoOpen)}
            aria-label="Info"
            aria-expanded={infoOpen}
            aria-controls={infoOpen ? infoId : undefined}
            title="Toggle info (I)"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
          </button>

          {/* More */}
          <div className="lb-action-wrap" ref={moreRef}>
            <button
              className="lb-action-btn"
              onClick={() => { setMoreOpen(!moreOpen); setShareOpen(false); }}
              aria-label="More"
              aria-expanded={moreOpen}
              title="More actions"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="2.65" /><circle cx="12" cy="12" r="2.65" /><circle cx="19" cy="12" r="2.65" />
              </svg>
            </button>
            {moreOpen && (
              <div className="lb-popover">
                <button className="lb-popover-row" onClick={handleDownload}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  Download original
                </button>
                {isVideo && (
                  <button className="lb-popover-row" onClick={() => {
                    const video = videoRef.current;
                    video?.pause();
                    setGifSelection({ photoId, start: video?.currentTime ?? 0 });
                    setMoreOpen(false);
                  }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <rect x="3" y="5" width="18" height="14" rx="2" />
                      <path d="m10 9 5 3-5 3z" />
                    </svg>
                    Create GIF
                  </button>
                )}
                {currentPhoto?.flickr_url && (
                  <a
                    href={currentPhoto.flickr_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="lb-popover-row"
                    onClick={() => setMoreOpen(false)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" />
                    </svg>
                    Open in Flickr
                  </a>
                )}
                {currentPhoto?.junk_reason && <>
                  <span className="lb-popover-admin-label">Marked as {JUNK_LABELS[currentPhoto.junk_reason].toLowerCase()}</span>
                  {isAdmin && <button className="lb-popover-row" disabled={keepPhoto.isPending}
                    onClick={() => keepPhoto.mutate(photoId)}>
                    {keepPhoto.isPending ? "Keeping…" : "Keep in Library"}
                  </button>}
                  {keepPhoto.isError && keepPhoto.variables === photoId && <p className="lb-popover-row" role="alert">{keepPhoto.error.message}</p>}
                </>}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="lb-viewer">
        <div className="lb-canvas">
          {/* ── Prev arrow ──────────────────────────────────────── */}
          {hasPrev && (
            <button
              className="lb-arrow lb-arrow-prev"
              onClick={() => onGoTo(index - 1)}
              aria-label="Previous photo"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
          )}

          {/* ── Next arrow ──────────────────────────────────────── */}
          {hasNext && (
            <button
              className="lb-arrow lb-arrow-next"
              onClick={() => onGoTo(index + 1)}
              aria-label="Next photo"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
          )}

          {/* ── Main image ──────────────────────────────────────── */}
          <div className="lb-image-area">
            {/* Video: a real player, with zoom and pan deliberately left out —
                they fight the transport controls and mean nothing for playback. */}
            {isVideo && (
              <video
                key={requestUrl}
                ref={videoRef}
                className="lb-main-video"
                src={requestUrl}
                poster={posterUrl}
                controls
                autoPlay
                playsInline
                preload="metadata"
                onLoadedData={() => setMediaResult({ url: requestUrl, loaded: true })}
                onError={() => setMediaResult({ url: requestUrl, loaded: false })}
                onClick={(e) => e.stopPropagation()}
              />
            )}

            {!isVideo && (
              <div
                ref={photoStageRef}
                className={`lb-photo-stage${zoomed ? " is-zoomed" : ""}`}
                onClick={handlePhotoClick}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={endPointerDrag}
                onPointerCancel={endPointerDrag}
                onLostPointerCapture={endPointerDrag}
                style={{ cursor: zoomed ? (dragging ? "grabbing" : "grab") : "zoom-in" }}
              >
                {!imageLoaded && cachedThumb && (
                  <img src={cachedThumb} alt="" className="lb-placeholder" referrerPolicy="no-referrer" draggable={false} style={photoTransform} />
                )}
                {requestUrl && (
                  <img
                    key={requestUrl}
                    src={requestUrl}
                    fetchPriority="high"
                    decoding="async"
                    alt={currentPhoto?.photo_title || ""}
                    className={`lb-main-image ${imageLoaded && !detailLoaded ? "is-loaded" : ""}`}
                    onLoad={() => setMediaResult({ url: requestUrl, loaded: true })}
                    onError={() => setMediaResult({ url: requestUrl, loaded: false })}
                    draggable={false}
                    style={photoTransform}
                  />
                )}
                {detailRequested && (
                  <img
                    key={photoId}
                    src={viewerImageUrl(photoId, true)}
                    fetchPriority="high"
                    decoding="async"
                    alt=""
                    aria-hidden="true"
                    className={`lb-main-image ${detailLoaded ? "is-loaded" : ""}`}
                    onLoad={() => setDetailResult({ photoId, loaded: true })}
                    onError={() => setDetailResult({ photoId, loaded: false })}
                    draggable={false}
                    style={photoTransform}
                  />
                )}
              </div>
            )}

            {/* Loading caption */}
            {!imageLoaded && !imageError && (
              <div className="lb-loading-caption">
                <span className="lb-loading-dot" />
                Loading preview...
              </div>
            )}
            {imageError && <div className="lb-loading-caption" role="alert">
              Could not load this photo. <button onClick={() => setRetry({ photoId, attempt: attempt + 1 })}>Retry</button>
            </div>}

            {/* Zoom indicator */}
            {zoomed && !isVideo && (
              <button type="button" className="lb-zoom-chip" onClick={() => setPhotoView(FIT_PHOTO_VIEW)}>
                {zoom.toFixed(1)}× · Reset zoom
              </button>
            )}
          </div>

        </div>
        {/* ── Thumb strip ─────────────────────────────────────── */}
        {total > 1 && (
          <div className="lb-thumb-strip" ref={thumbStripRef} aria-label="Filmstrip">
            {photos.map((p, i) => (
              <button
                key={p.photo_id}
                className={`lb-thumb ${i === index ? "is-active" : ""}`}
                onClick={() => onGoTo(i)}
                aria-label={`${p.media_kind === "video" ? "Video" : "Photo"} ${i + 1}`}
                aria-current={i === index ? "true" : undefined}
              >
                <OptimizedPhoto photoId={p.photo_id} video={p.media_kind === "video"} thumbnailUrl={p.thumbnail_url} defer={prioritizing} />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── Side meta panel ─────────────────────────────────── */}
      {infoOpen && (
        <aside className="lb-info-panel" id={infoId} aria-label="Photo details">
          <header className="lb-info-head">
            <h3 className="lb-info-title">Details</h3>
            <button className="lb-info-close" onClick={closeInfo} aria-label="Close details">
              <CloseIcon size={16} />
            </button>
          </header>

          <div className="lb-info-meta">
            {(metadata?.date_taken || currentPhoto?.date_taken) && (
              <span>
                {new Date(metadata?.date_taken || currentPhoto?.date_taken || "").toLocaleString("en-GB", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                }).replace(",", " ·")}
              </span>
            )}
            {metadata?.location_name && <span>{metadata.location_name}</span>}
            {metadata?.uploaded_by && <span>Uploaded by {metadata.uploaded_by}</span>}
            {metadata?.width && metadata?.height && (
              <span>
                {metadata.width} × {metadata.height}
                {isVideo && currentPhoto?.duration_seconds
                  ? ` · ${Math.floor(currentPhoto.duration_seconds / 60)}:${String(
                      Math.round(currentPhoto.duration_seconds % 60),
                    ).padStart(2, "0")}`
                  : ""}
              </span>
            )}
          </div>

          {/* People */}
          {peopleTags.length > 0 && (
            <section className="lb-info-section">
              <h4 className="lb-info-label">People here</h4>
              <div className="lb-info-chips">
                {peopleTags.map((d) => (
                  <span key={d.id} className="lb-person-chip">
                    {d.chip && (
                      <img src={d.chip} alt="" className="lb-person-chip-img" />
                    )}
                    {d.cluster_label}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* Other detections */}
          {Object.entries(groupedDetections)
            .filter(([cat]) => cat !== "people")
            .map(([cat, dets]) => (
              <section key={cat} className="lb-info-section">
                <h4 className="lb-info-label">{cat.charAt(0).toUpperCase() + cat.slice(1)}</h4>
                <div className="lb-info-chips">
                  {dets.map((d) => (
                    <span key={d.id} className="lb-tag-chip">
                      {d.cluster_label || d.subtype || cat}
                    </span>
                  ))}
                </div>
              </section>
            ))}

          {/* Where — the name is in the meta block above; this is the fix */}
          {metadata?.latitude != null && metadata?.longitude != null && (
            <section className="lb-info-section">
              <h4 className="lb-info-label">Where</h4>
              <p className="lb-info-coords">
                {metadata.latitude.toFixed(4)}, {metadata.longitude.toFixed(4)}
              </p>
            </section>
          )}

          {/* Camera */}
          {(metadata?.camera_make || metadata?.camera_model) && (
            <section className="lb-info-section">
              <h4 className="lb-info-label">Camera</h4>
              <div className="lb-exif-grid">
                {metadata.camera_model && (
                  <div className="lb-exif-row">
                    <span>Model</span>
                    <span>{metadata.camera_model}</span>
                  </div>
                )}
                {metadata.lens && (
                  <div className="lb-exif-row">
                    <span>Lens</span>
                    <span>{metadata.lens}</span>
                  </div>
                )}
                {metadata.focal_length && (
                  <div className="lb-exif-row">
                    <span>Focal</span>
                    <span>{metadata.focal_length}</span>
                  </div>
                )}
                {metadata.aperture && (
                  <div className="lb-exif-row">
                    <span>Aperture</span>
                    <span>f/{metadata.aperture}</span>
                  </div>
                )}
                {metadata.shutter_speed && (
                  <div className="lb-exif-row">
                    <span>Shutter</span>
                    <span>{metadata.shutter_speed}</span>
                  </div>
                )}
                {metadata.iso && (
                  <div className="lb-exif-row">
                    <span>ISO</span>
                    <span>{metadata.iso}</span>
                  </div>
                )}
                {metadata.width && metadata.height && (
                  <div className="lb-exif-row">
                    <span>Size</span>
                    <span>{metadata.width} x {metadata.height}</span>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Tags */}
          {metadata?.tags && (
            <section className="lb-info-section">
              <h4 className="lb-info-label">Also in view</h4>
              <div className="lb-info-chips">
                {(Array.isArray(metadata.tags) ? metadata.tags : String(metadata.tags || "").split(","))
                  .map((t: string) => t.trim())
                  .filter(Boolean)
                  .map((tag) => (
                    <span key={tag} className="lb-tag-chip">
                      {tag}
                    </span>
                  ))}
              </div>
            </section>
          )}

        </aside>
      )}

      {isVideo && gifEditor && (
        <Suspense fallback={<span role="status">Opening GIF editor…</span>}>
          <VideoGifDialog src={requestUrl} title={title} initialStart={gifEditor.start}
            onClose={() => setGifSelection(undefined)} />
        </Suspense>
      )}
    </dialog>
  );
}
