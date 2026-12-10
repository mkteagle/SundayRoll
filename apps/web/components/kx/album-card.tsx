import Link from "next/link";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { BACKEND, fmt } from "@/lib/constants";

export type Concert = {
  date: string;
  artists: string[];
  venue: string | null;
};

export type Album = {
  slug?: string | null;
  id: string;
  name: string;
  photo_count: number;
  professional_photo_count?: number;
  description: string;
  cover_photo_id?: string | null;
  cover_media_kind?: "photo" | "video" | null;
  concert?: Concert | null;
  event_date?: string | null;
};

export const albumsQuery = {
  queryKey: ["kx-albums"],
  queryFn: async ({ signal }: { signal: AbortSignal }): Promise<{ albums: Album[] }> => {
    const response = await fetch(`${BACKEND}/albums`, { signal });
    if (!response.ok) throw new Error("Albums could not be loaded.");
    return response.json();
  },
};

const concertDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });

export function isPerformanceAlbum(name: string) {
  return /\brecital\b|^(?:madison\s+)?singers\b/i.test(name);
}

export const eventCategories = {
  concerts: "Concerts",
  weddings: "Weddings",
  "photo-sessions": "Studio & Portrait Sessions",
  performances: "Performances",
  "comedy-shows": "Comedy Shows",
  "plays-and-musicals": "Plays & Musicals",
  "other-events": "Other Events",
} as const;

export type EventCategory = keyof typeof eventCategories;

export function eventCategoryURL(category: string) {
  return `/albums/events?category=${encodeURIComponent(category)}`;
}

export function eventSection({ name, slug, concert }: Album) {
  let id: EventCategory;
  if (slug?.startsWith("photo-session-")) id = "photo-sessions";
  else if (slug?.startsWith("wedding-") || (
    /\bwedding\b/i.test(name)
    && !/\b(?:anniversary|planning|invitations?|gowns?|dresses|rings?|ideas|inspiration|showers?)\b/i.test(name)
  )) id = "weddings";
  else if (!concert) return null;
  else if (/\bstand[- ]up comedy\b/i.test(name)) id = "comedy-shows";
  else if (slug?.startsWith("theater-")) id = "plays-and-musicals";
  else if (isPerformanceAlbum(name)) id = "performances";
  else id = "concerts";
  return { id, label: eventCategories[id] };
}

export function concertDetails(concert: Concert) {
  return [concertDate.format(new Date(concert.date)), concert.venue].filter(Boolean).join(" · ");
}

export function AlbumCard({ album }: { album: Album }) {
  return (
    <Link href={`/albums/${album.id}`} className="kx-album-card">
      <span className="kx-album-cover" aria-hidden="true">
        {album.cover_photo_id && <OptimizedPhoto photoId={album.cover_photo_id} video={album.cover_media_kind === "video"} />}
      </span>
      <strong>{album.name}</strong>
      <small>{fmt.format(album.photo_count)} {album.photo_count === 1 ? "item" : "items"}</small>
      {album.concert ? <p>{concertDetails(album.concert)}</p> : album.event_date
        ? <p>{concertDate.format(new Date(album.event_date))}</p> : album.description && <p>{album.description}</p>}
    </Link>
  );
}
