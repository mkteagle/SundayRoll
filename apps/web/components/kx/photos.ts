import { photoImageUrl } from "@/lib/image-delivery";
import type { JunkReason } from "@/lib/library-junk";
import { BACKEND } from "@/lib/constants";
import { dateParam } from "@/lib/filter-url";

/** One row of `/library/photos`. */
export interface LibraryPhoto {
  photo_id: string;
  photo_title: string;
  /** null when no capture date could be recovered; grouped as "Undated". */
  date_taken: string | null;
  media_kind: "photo" | "video";
  is_live_photo?: boolean;
  duration_seconds: number | null;
  flickr_url?: string;
  thumbnail_url?: string;
  junk_reason?: JunkReason | null;
}

/**
 * Videos carry a poster frame on the local variant endpoint; photos go
 * through the image proxy, which resolves NAS originals before Flickr.
 */
export function thumbUrl(photo: Pick<LibraryPhoto, "photo_id" | "media_kind">): string {
  return photo.media_kind === "video"
    ? `${BACKEND}/photos/${encodeURIComponent(photo.photo_id)}/local?variant=thumb`
    : photoImageUrl(photo.photo_id, 320);
}

/** 9:05, or 1:02:33 once it runs past an hour. */
export function formatDuration(seconds: number | null | undefined): string | null {
  if (!seconds || seconds <= 0) return null;
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
}

export interface DaySection {
  /** YYYY-MM-DD, used as the React key and the scroll anchor id. */
  key: string;
  /** "Saturday, 14 June" — the year is added when it is not this one. */
  label: string;
  year: number;
  photos: LibraryPhoto[];
}

const DAY_FORMAT = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const DAY_FORMAT_WITH_YEAR = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * Split an ordered photo list into day sections. The list is already sorted by
 * the API, so this only has to break on a change of calendar day.
 */
export function groupByDay(photos: LibraryPhoto[]): DaySection[] {
  const thisYear = new Date().getFullYear();
  const sections: DaySection[] = [];

  for (const photo of photos) {
    // The catalog stores the photographer's calendar day in the ISO date prefix.
    const day = dateParam(photo.date_taken?.slice(0, 10) ?? null);
    const key = day || "undated";
    const last = sections[sections.length - 1];
    if (last && last.key === key) {
      last.photos.push(photo);
      continue;
    }
    const year = day ? Number(day.slice(0, 4)) : 0;
    const formatter = year === thisYear ? DAY_FORMAT : DAY_FORMAT_WITH_YEAR;
    sections.push({
      key,
      label: day ? formatter.format(new Date(day)) : "Undated",
      year,
      photos: [photo],
    });
  }

  return sections;
}

/**
 * Which tiles break the mosaic's rhythm. Deterministic on position so the
 * layout does not reshuffle as later pages arrive.
 */
export function tileSpan(indexInDay: number): "" | "wide" | "big" {
  if (indexInDay === 0) return "big";
  if (indexInDay % 8 === 7) return "wide";
  return "";
}
