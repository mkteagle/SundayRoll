"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { dateParam, replaceFilterParams } from "@/lib/filter-url";
import { VirtualPhotoRows } from "./virtual-photo-rows";
import { KxSearchPopover } from "./search-popover";
import { ChevronDownIcon, LIBRARY_ICON_PATHS, NavIcon, ZoomInIcon, ZoomOutIcon } from "./icons";

import { Fragment, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BACKEND, fmt } from "@/lib/constants";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { TILE_MAX, TILE_MIN, useKxUi } from "@/components/kx/ui-state";
import { useLibraryMediaCounts } from "@/components/kx/use-library";
import { KxEmpty, KxEmptyLibrary, KxErrorBanner, KxSkeletonGrid } from "@/components/kx/states";
import { KxSelectBar } from "@/components/kx/select-bar";
import { useLibraryDayLabels } from "@/components/kx/day-labels";
import { formatDuration, groupByDay, thumbUrl, type LibraryPhoto } from "@/components/kx/photos";
import { eventCategoryURL, eventSection, type Album } from "@/components/kx/album-card";
import { ConcertDetails } from "@/components/kx/concert-details";
import { seasonalCollectionTitle, seasonalEventsLabel, seasonalEventsURL, type Holiday } from "@/lib/seasonal";

type Page = {
  photos: LibraryPhoto[];
  next_cursor: string | null;
  thumbnailScope?: string;
  professional?: boolean;
  holiday?: Holiday;
  seasonal_year?: number;
};

/** Movement in px before a mouse-down turns into a marquee sweep. */
const DRAG_THRESHOLD = 8;
const LIVE_PHOTOS_KEY = "sundayroll-library-live-photos";

function yearStops(years: number[], selected: number | null) {
  const last = years.length - 1;
  let indices = years.map((_, index) => index);
  if (years.length > 7) {
    const current = selected === null ? -1 : years.indexOf(selected);
    const center = Math.min(last - 2, Math.max(2, current));
    indices = current <= 1 ? [0, 1, Math.floor(last / 2), last]
      : [0, center - 1, center, center + 1, last];
  }
  return indices.map((index, position) => ({
    year: years[index],
    gapBefore: position > 0 && index > indices[position - 1] + 1,
  }));
}

interface Marquee {
  left: number;
  top: number;
  width: number;
  height: number;
}

type LibraryProps = {
  timeline?: boolean;
  albumId?: string;
  junkOnly?: boolean;
  professionalOnly?: boolean;
  seasonal?: { holiday: Holiday; year: number };
};

export function ChronologicalLibrary(props: LibraryProps) {
  return <Suspense fallback={<main className="kx-page"><KxSkeletonGrid count={18} /></main>}>
    <FilteredLibrary {...props} />
  </Suspense>;
}

function FilteredLibrary({ timeline = false, albumId, junkOnly = false, professionalOnly = false, seasonal }: LibraryProps) {
  const { selecting, setSelecting, selected, setSelected, toggleSelected, setUploadOpen, tile, zoomIn, zoomOut } = useKxUi();
  const { openLightbox } = useLightbox();
  const mainLibrary = !albumId && !timeline && !junkOnly && !professionalOnly && !seasonal;
  const { data: counts } = useLibraryMediaCounts(junkOnly ? "junk" : "library", !albumId && !professionalOnly && !seasonal);



  const columnRef = useRef<HTMLDivElement>(null);
  const scrollToTop = useCallback(() => {
    columnRef.current?.closest<HTMLElement>(".kx-content")?.scrollTo({ top: 0, behavior: "auto" });
  }, []);
  /** Live tile nodes, keyed by photo id — the marquee hit-tests against these. */
  const tileNodes = useRef(new Map<string, HTMLElement>());

  /** Set while a drag is finishing so the trailing click does not open a photo. */
  const draggedRef = useRef(false);

  const [marquee, setMarquee] = useState<Marquee | null>(null);
  /**
   * The year the scrubber has seeked to, or null for the whole library.
   *
   * The list is newest-first, so seeking is a matter of starting the query at
   * the end of that year and letting the keyset cursor carry on backwards.
   * Paging forward until the year turned up — the previous approach — meant
   * roughly 250 sequential requests to reach 2003 in a library this size,
   * which reads as the scrubber simply not working.
   */
  const filters = useSearchParams();
  const year = filters.get("year") ?? "";
  const dateFrom = dateParam(filters.get("date_from"));
  const dateTo = dateParam(filters.get("date_to"));
  const seekYear = !dateFrom && !dateTo && /^[1-9]\d{3}$/.test(year) ? Number(year) : null;
  const [visibleYear, setVisibleYear] = useState<number | null>(null);
  const mediaParam = filters.get("media");
  const mediaChoice = !junkOnly && (mediaParam === "photo" || mediaParam === "video" || (albumId && mediaParam === "professional"))
    ? mediaParam : "all";
  const professional = professionalOnly || mediaChoice === "professional";
  const media = professional ? "photo" : mediaChoice;
  const showLivePhotosToggle = mainLibrary && media === "all";
  const [showLivePhotos, setShowLivePhotos] = useState<boolean | null>(null);
  useEffect(() => {
    if (!mainLibrary) return;
    try {
      setShowLivePhotos(window.localStorage.getItem(LIVE_PHOTOS_KEY) !== "off");
    } catch {
      setShowLivePhotos(true);
    }
  }, [mainLibrary]);
  const includeLivePhotos = !showLivePhotosToggle || showLivePhotos !== false;
  const filtersReady = !showLivePhotosToggle || showLivePhotos !== null;
  function toggleLivePhotos() {
    const next = !includeLivePhotos;
    try {
      window.localStorage.setItem(LIVE_PHOTOS_KEY, next ? "on" : "off");
    } catch {
      // The filter still works when the browser blocks storage.
    }
    setShowLivePhotos(next);
    if (!next && selected.size) setSelected(new Set());
    setVisibleYear(null);
    scrollToTop();
  }
  function changeMedia(value: string) {
    replaceFilterParams({ media: value === "all" ? null : value });
    setVisibleYear(null);
    scrollToTop();
  }
  const [grain, setGrain] = useState<"days" | "months" | "years">(timeline ? "months" : "days");
  const dateLabel = [dateFrom, dateTo].filter(Boolean).join(" – ") || seekYear;
  const [dateOpen, setDateOpen] = useState(false);
  const yearPicker = useRef<HTMLSelectElement>(null);
  const yearRail = useRef<HTMLElement>(null);
  const [layoutOpen, setLayoutOpen] = useState(false);

  const { data, error, isPending, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } =
    useInfiniteQuery<Page>({
      queryKey: ["library-mosaic", media, seekYear, dateFrom, dateTo, albumId, junkOnly, professional, seasonal, includeLivePhotos],
      enabled: filtersReady,
      initialPageParam: null as string | null,
      queryFn: async ({ pageParam, signal }) => {
        const params = new URLSearchParams({ sort: "newest", media, limit: "96", signed_thumbnails: "true" });
        if (!includeLivePhotos) params.set("include_live_photos", "false");
        if (junkOnly) params.set("junk", "only");
        if (pageParam) params.set("cursor", pageParam as string);
        if (albumId) params.set("album_id", albumId);
        if (seasonal) {
          params.set("holiday", seasonal.holiday);
          params.set("seasonal_year", String(seasonal.year));
        }
        if (professional) params.set("professional", "true");
        if (dateFrom) params.set("date_from", dateFrom);
        if (dateTo || seekYear) params.set("date_to", dateTo || `${seekYear}-12-31`);
        const response = await fetch(`${BACKEND}/library/photos?${params}`, { signal });
        if (!response.ok) throw new Error("The library could not be loaded.");
        const page: Page = await response.json();
        if (professional && !page.professional) throw new Error("The catalog API needs an update to filter professional photos.");
        if (seasonal && (page.holiday !== seasonal.holiday || page.seasonal_year !== seasonal.year)) {
          throw new Error("This seasonal collection could not be loaded.");
        }
        return { ...page, thumbnailScope: response.headers.get("X-Kindred-Thumbnail-Scope") ?? undefined };
      },
      getNextPageParam: (page) => page.next_cursor ?? undefined,
    });

  const photos = useMemo(
    () =>
      Array.from(
        new Map((data?.pages.flatMap((p) => p.photos) ?? []).map((p) => [p.photo_id, p])).values(),
      ),
    [data],
  );

  const sections = useMemo(() => {
    const days = groupByDay(photos);
    if (grain === "days") return days;
    const groups: ReturnType<typeof groupByDay> = [];
    for (const day of days) {
      const key = day.key === "undated" ? day.key : day.key.slice(0, grain === "years" ? 4 : 7);
      const last = groups[groups.length - 1];
      if (last?.key === key) last.photos.push(...day.photos);
      else groups.push({ ...day, key, photos: [...day.photos], label: key === "undated" ? "Undated" : grain === "years" ? key : new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(new Date(`${key}-01T12:00:00`)) });
    }
    return groups;
  }, [photos, grain]);

  const dated = photos.filter(photo => photo.date_taken);
  const dayLabels = useLibraryDayLabels(dated[dated.length - 1]?.date_taken?.slice(0, 10), dated[0]?.date_taken?.slice(0, 10));

  const lightboxPhotos = useMemo<LightboxPhoto[]>(
    () =>
      photos.map((photo) => ({
        photo_id: photo.photo_id,
        thumb_url: thumbUrl(photo),
        thumbnail_url: photo.thumbnail_url,
        photo_title: photo.photo_title,
        date_taken: photo.date_taken,
        media_kind: photo.media_kind,
        duration_seconds: photo.duration_seconds,
        flickr_url: photo.flickr_url,
        junk_reason: photo.junk_reason,
      })),
    [photos],
  );

  // The whole span up front. Deriving it from the pages fetched so far would
  // give a scrubber that grows as you scroll, which is the one thing a
  // scrubber exists to avoid; /library/years answers it in a single group-by.
  const { data: yearRows } = useQuery<{ years: { year: number; count: number }[] }>({
    queryKey: ["library-years", media, junkOnly, Boolean(albumId), professional, includeLivePhotos],
    enabled: !seasonal && filtersReady,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ media, junk: junkOnly ? "only" : albumId ? "all" : "default" });
      if (!includeLivePhotos) params.set("include_live_photos", "false");
      if (professional) params.set("professional", "true");
      const response = await fetch(`${BACKEND}/library/years?${params}`, { signal });
      if (!response.ok) throw new Error("The year list could not be loaded.");
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const years = useMemo(() => {
    if (yearRows) return yearRows.years.map((row) => row.year);
    // Until it lands, the years already on screen are better than none.
    const seen: number[] = [];
    for (const section of sections) {
      if (section.year && !seen.includes(section.year)) seen.push(section.year);
    }
    return seen;
  }, [yearRows, sections]);

  const activeYear = isPending ? seekYear : visibleYear;
  const railStops = useMemo(() => {
    const available = activeYear !== null && !years.includes(activeYear)
      ? [...years, activeYear].sort((a, b) => b - a)
      : years;
    return yearStops(available, activeYear);
  }, [years, activeYear]);
  const showRail = !albumId && railStops.length > 0;

  useLayoutEffect(() => {
    const rail = yearRail.current;
    const body = rail?.parentElement;
    const scroller = body?.closest<HTMLElement>(".kx-content");
    if (!rail || !body || !scroller) return;
    const desktop = window.matchMedia("(width > 900px)");
    const edgeInset = 12;
    let frame = 0;
    let lastHeight = -1;
    const fitRail = () => {
      frame = 0;
      if (!desktop.matches) return;
      const gridTop = body.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const height = Math.max(0, Math.floor(scroller.clientHeight - Math.max(edgeInset, gridTop) - edgeInset));
      if (height === lastHeight) return;
      lastHeight = height;
      rail.style.setProperty("--year-rail-height", `${height}px`);
    };
    const schedule = () => {
      if (desktop.matches && !frame) frame = requestAnimationFrame(fitRail);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    observer.observe(body);
    // The date controls can move the grid independently of scrolling.
    const main = body.closest("main");
    if (main) observer.observe(main);
    scroller.addEventListener("scroll", schedule, { passive: true });
    fitRail();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      scroller.removeEventListener("scroll", schedule);
    };
  }, [showRail]);

  const showYearPicker = () => {
    setDateOpen(true);
    requestAnimationFrame(() => yearPicker.current?.focus());
  };

  const seekToYear = useCallback((year: number) => {
    replaceFilterParams({ year: String(year), date_from: null, date_to: null });
    scrollToTop();
  }, [scrollToTop]);

  const clearDate = useCallback(() => {
    replaceFilterParams({ year: null, date_from: null, date_to: null });
    scrollToTop();
  }, [scrollToTop]);

  /* ── Selection ───────────────────────────────────────────────────── */

  const selectDay = useCallback(
    (ids: string[]) => {
      setSelecting(true);
      setSelected((current) => {
        const next = new Set(current);
        const allOn = ids.every((id) => next.has(id));
        for (const id of ids) {
          if (allOn) next.delete(id);
          else next.add(id);
        }
        return next;
      });
    },
    [setSelected, setSelecting],
  );

  /**
   * Drag-to-sweep. Starting on an already-selected tile sweeps the selection
   * off again; anything else adds. The threshold keeps a plain click from
   * being read as a one-pixel drag.
   */
  const onColumnMouseDown = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement;
      if (target.closest("[data-selectday]")) return;

      const startTile = target.closest<HTMLElement>("[data-photo-id]");
      const startId = startTile?.dataset.photoId;
      const mode: "add" | "remove" = startId && selected.has(startId) ? "remove" : "add";
      const base = new Set(selected);
      const x0 = event.clientX;
      const y0 = event.clientY;
      let live = false;

      const move = (moveEvent: MouseEvent) => {
        if (!live && Math.abs(moveEvent.clientX - x0) + Math.abs(moveEvent.clientY - y0) < DRAG_THRESHOLD) {
          return;
        }
        if (!live) {
          live = true;
          draggedRef.current = true;
          setSelecting(true);
        }

        const left = Math.min(x0, moveEvent.clientX);
        const right = Math.max(x0, moveEvent.clientX);
        const top = Math.min(y0, moveEvent.clientY);
        const bottom = Math.max(y0, moveEvent.clientY);

        const column = columnRef.current?.getBoundingClientRect();
        if (column) {
          setMarquee({
            left: left - column.left,
            top: top - column.top,
            width: right - left,
            height: bottom - top,
          });
        }

        const next = new Set(base);
        tileNodes.current.forEach((node, id) => {
          const box = node.getBoundingClientRect();
          const hit = box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom;
          if (!hit) return;
          if (mode === "add") next.add(id);
          else next.delete(id);
        });
        setSelected(next);
      };

      const up = () => {
        document.removeEventListener("mousemove", move);
        document.removeEventListener("mouseup", up);
        setMarquee(null);
        // Cleared after the click event that follows mouseup has been swallowed.
        if (live) setTimeout(() => (draggedRef.current = false), 0);
      };

      document.addEventListener("mousemove", move);
      document.addEventListener("mouseup", up);
    },
    [selected, setSelected, setSelecting],
  );

  const onTileClick = useCallback(
    (photo: LibraryPhoto) => {
      if (draggedRef.current) return;
      if (selecting) {
        toggleSelected(photo.photo_id);
        return;
      }
      openLightbox(photo.photo_id, lightboxPhotos);
    },
    [selecting, toggleSelected, openLightbox, lightboxPhotos],
  );

  const registerTile = useCallback((id: string, node: HTMLElement | null) => {
    if (node) tileNodes.current.set(id, node);
    else tileNodes.current.delete(id);
  }, []);

  const album = useQuery<Album>({
    queryKey: ["album", albumId], enabled: !!albumId,
    queryFn: async ({ signal }) => {
      const response = await fetch(`${BACKEND}/albums/${encodeURIComponent(albumId!)}?include_professional=true`, { signal });
      if (!response.ok) throw new Error("This album could not be loaded");
      return response.json();
    },
  });
  const concert = album.data?.concert;
  const section = album.data ? eventSection(album.data) : null;
  const albumBack = section ? { href: eventCategoryURL(section.id), label: section.label } : { href: "/albums", label: "Albums" };
  const professionalCount = album.data?.professional_photo_count;
  const showProfessionalChip = Boolean(professionalCount) && album.data?.slug !== "professional-photos";
  const totalItems = professional ? professionalCount
    : albumId ? album.data?.photo_count
    : media === "photo" ? counts?.photos : media === "video" ? counts?.videos
    : !includeLivePhotos ? (counts?.live_photos === undefined ? undefined : counts.total_files - counts.live_photos)
    : counts?.total_files;

  return (
    <main className={`kx-page kx-library-page${mainLibrary ? " kx-library-main" : ""}`}>
      <div className="kx-pagehead">
        <div className="kx-pagehead-copy">
          {albumId && <Link href={albumBack.href} className="kx-connection-help">← {albumBack.label}</Link>}
          {junkOnly && <Link href="/gallery" className="kx-connection-help">← Library</Link>}
          {professionalOnly && <Link href="/categories" className="kx-connection-help">← Categories</Link>}
          {seasonal && <Link href={seasonalEventsURL(seasonal.holiday)} className="kx-connection-help">← {seasonalEventsLabel(seasonal.holiday)}</Link>}
          <h1 className="kx-title">{seasonal ? seasonalCollectionTitle(seasonal.holiday, seasonal.year) : albumId ? album.data?.name || "Album" : timeline ? "Timeline" : junkOnly ? "Junk" : professionalOnly ? "Professional Photos" : "Library"}</h1>
        </div>
        {mainLibrary && <KxSearchPopover library />}
        <div className="kx-pagehead-pills">
          <button className="kx-button" onClick={() => setSelecting(!selecting)} aria-pressed={selecting}>
            {selecting ? "Cancel" : "Select"}
          </button>
          {!junkOnly && !seasonal && <button className="kx-button primary" onClick={() => setUploadOpen(true)}>
            <NavIcon d="M12 5v14M5 12h14" size={18} /> Add photos
          </button>}
        </div>
      </div>
      {albumId && concert && section?.id !== "weddings" && section?.id !== "photo-sessions" && <ConcertDetails albumId={albumId} concert={concert} description={album.data?.description} />}
      {junkOnly && <p className="kx-setting-description">Automatically marked photos. A household owner can keep individual photos from the photo viewer.</p>}
      {mainLibrary && <nav className="kx-library-views" aria-label="Browse the library">
        <Link href="/categories" prefetch={false}><NavIcon d="M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z" size={16} /> Categories</Link>
        <Link href="/timeline" prefetch={false}><NavIcon d={LIBRARY_ICON_PATHS.timeline} size={16} /> Timeline</Link>
        <Link href="/shares" prefetch={false}><NavIcon d={LIBRARY_ICON_PATHS.shared} size={16} /> Shared</Link>
      </nav>}
      <div className="kx-library-filters">
        <div className="kx-chiprow" role="group" aria-label="Library filters">
          {!junkOnly && !professionalOnly && [["all", mainLibrary ? "All" : "All media"], ["photo", "Photos"], ["video", "Videos"],
            ...(showProfessionalChip ? [["professional", "Professional Photos"]] : [])].map(([value, label]) => (
            <button key={value} className={`kx-chip ${mediaChoice === value ? "is-active" : ""}`} aria-pressed={mediaChoice === value} onClick={() => changeMedia(value)}>{label}</button>
          ))}
          {showLivePhotosToggle && <button type="button" className="kx-chip kx-library-live-toggle" role="switch"
            aria-checked={includeLivePhotos} disabled={!filtersReady} onClick={toggleLivePhotos}>
            <span className="kx-library-switch-track" aria-hidden="true" /> Show Live Photos
          </button>}
          <button className={`kx-chip withface ${dateLabel ? "is-active" : ""}`} aria-expanded={dateOpen} onClick={() => setDateOpen(!dateOpen)}>
            <NavIcon d="M3 6h18v15H3z M3 10h18 M8 3v5m8-5v5" size={16} />
            Date{dateLabel ? ` · ${dateLabel}` : ""} <ChevronDownIcon />
          </button>
          <button className="kx-chip withface" aria-label="Tile size" aria-expanded={layoutOpen} onClick={() => setLayoutOpen(!layoutOpen)}>
            <NavIcon d="M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z" size={16} />
            <ChevronDownIcon />
          </button>
          {mainLibrary && <Link className="kx-chip" href="/gallery/junk">Junk</Link>}
          {layoutOpen && <div className="kx-tile-size" role="group" aria-label="Adjust tile size">
            <button className="kx-iconbutton" onClick={zoomOut} disabled={tile <= TILE_MIN} aria-label="Smaller tiles"><ZoomOutIcon /></button>
            <button className="kx-iconbutton" onClick={zoomIn} disabled={tile >= TILE_MAX} aria-label="Bigger tiles"><ZoomInIcon /></button>
          </div>}
        </div>
        {filtersReady && totalItems !== undefined && !timeline && <span className="kx-library-total">{fmt.format(totalItems)} items</span>}
        {timeline && <div className="kx-grain" role="group" aria-label="Group timeline">
          {(["years", "months", "days"] as const).map(value => <button key={value} className={grain === value ? "is-active" : ""} aria-pressed={grain === value} onClick={() => setGrain(value)}>{value[0].toUpperCase() + value.slice(1)}</button>)}
        </div>}
      </div>
      {dateOpen && <div className="kx-date-filter">
        <label>From <input className="kx-input" type="date" value={dateFrom} max={dateTo || undefined}
          onChange={event => { replaceFilterParams({ date_from: event.target.value, year: null }); scrollToTop(); }} /></label>
        <label>To <input className="kx-input" type="date" value={dateTo} min={dateFrom || undefined}
          onChange={event => { replaceFilterParams({ date_to: event.target.value, year: null }); scrollToTop(); }} /></label>
        {years.length > 0 && <label>Jump to year <select ref={yearPicker} className="kx-input" value={seekYear ?? ""} onChange={event => {
          if (event.target.value) seekToYear(Number(event.target.value));
        }}>
          <option value="">Choose a year</option>
          {years.map(year => <option key={year} value={year}>{year}</option>)}
        </select></label>}
        {dateLabel && <button className="kx-button" onClick={clearDate}>Show all dates</button>}
      </div>}


      <div className="kx-library-body">
        <div className="kx-mosaic-column" ref={columnRef} onMouseDown={onColumnMouseDown}>
          <VirtualPhotoRows key={data?.pages[0]?.thumbnailScope} sections={sections} selected={selected} selecting={selecting}
            thumbnailScope={data?.pages[0]?.thumbnailScope}
            onSelectDay={selectDay} onTileClick={onTileClick} registerTile={registerTile}
            onVisibleYear={setVisibleYear}
            dayLabels={grain === "days" ? dayLabels : undefined}
            hasNextPage={hasNextPage} fetching={isFetchingNextPage} error={Boolean(error)}
            fetchNextPage={() => void fetchNextPage()}
          />

          {marquee && (
            <div
              className="kx-marquee"
              style={{ left: marquee.left, top: marquee.top, width: marquee.width, height: marquee.height }}
            />
          )}

          {isPending && <KxSkeletonGrid count={18} />}
          {!isPending && !error && photos.length === 0 && (junkOnly
            ? <KxEmpty title="No marked photos here" body="Photos that Sunday Roll marks will appear here." />
            : seasonal ? <KxEmpty title="No matches in this collection"
                body={seasonal.holiday === "christmas-cards" ? "Choose another year to browse more cards." : "Browse Seasonal for more holiday photos and videos."}
                action={{ label: `Browse ${seasonalEventsLabel(seasonal.holiday)}`, href: seasonalEventsURL(seasonal.holiday) }} />
            : professional ? <KxEmpty title="No professional photos match these filters" body={professionalOnly ? "Clear the date filter or browse all photos." : "Choose another date or select All media."}
                action={professionalOnly ? { label: "Browse the library", href: "/gallery" } : undefined} />
            : !includeLivePhotos ? <KxEmpty title="No items match these filters" body="Live Photos are hidden from this view."
                action={{ label: "Show Live Photos", onClick: toggleLivePhotos }} /> : <KxEmptyLibrary />)}
          {error && (
            <KxErrorBanner
              detail={(error as Error).message}
              onRetry={() => void (photos.length ? fetchNextPage() : refetch())}
            />
          )}
          {isFetchingNextPage && (
            <div className="kx-library-loading" role="status">
              <span className="kx-spinner-ring" aria-hidden="true" />
              Loading more items…
            </div>
          )}
          {!hasNextPage && photos.length > 0 && <p className="kx-status">That&rsquo;s everything.</p>}

        </div>
        {showRail && (
          <nav ref={yearRail} className="kx-scrubber" aria-label="Jump to year">
            <button className="kx-year-all" type="button" onClick={clearDate} title="Show all dates">
              All
            </button>
            <ol>
              {railStops.map(({ year, gapBefore }) => (
                <Fragment key={year}>
                  {gapBefore && <li>
                    <button className="kx-year-gap" type="button" onClick={showYearPicker} aria-label="Choose another year" title="Choose another year">
                      <span aria-hidden="true">…</span>
                    </button>
                  </li>}
                  <li>
                    <button type="button" aria-current={activeYear === year ? "true" : undefined} onClick={() => seekToYear(year)}>
                      <span className="kx-year-marker" aria-hidden="true" />
                      <span>{year}</span>
                    </button>
                  </li>
                </Fragment>
              ))}
            </ol>
          </nav>
        )}
      </div>

      <KxSelectBar />

    </main>
  );
}
