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
  description: string;
  cover_photo_id?: string | null;
  cover_media_kind?: "photo" | "video" | null;
  concert?: Concert | null;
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

export function eventSection({ name, slug }: Album) {
  if (/\bstand[- ]up comedy\b/i.test(name)) return { id: "comedy-shows", label: "Comedy Shows" };
  if (slug?.startsWith("theater-")) return { id: "plays-and-musicals", label: "Plays & Musicals" };
  if (isPerformanceAlbum(name)) return { id: "performances", label: "Performances" };
  return { id: "concerts", label: "Concerts" };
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
      {album.concert ? <p>{concertDetails(album.concert)}</p> : album.description && <p>{album.description}</p>}
    </Link>
  );
}
