"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BACKEND } from "@/lib/constants";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { useLightbox } from "@/components/photo-lightbox";
import { concertDetails, type Concert } from "./album-card";
import { thumbUrl, type LibraryPhoto } from "./photos";

type Setlist = {
  url: string;
  sets: { name?: string; encore?: number; song: { name: string; info?: string }[] }[];
};

export function ConcertDetails({ albumId, concert }: { albumId: string; concert: Concert }) {
  const { openLightbox } = useLightbox();
  const { data, isPending, isError } = useQuery<{ setlist: Setlist | null; related: LibraryPhoto[] }>({
    queryKey: ["concert-details", albumId],
    queryFn: async ({ signal }) => {
      const response = await fetch(`${BACKEND}/albums/${encodeURIComponent(albumId)}/concert`, { signal });
      if (!response.ok) throw new Error("Concert details could not be loaded.");
      return response.json();
    },
  });
  const setlist = data?.setlist;
  const source = setlist?.url ?? concert.setlist_url;
  const setlistUrl = source && /^https:\/\/www\.setlist\.fm\/setlist\//.test(source) ? source : null;
  const related = data?.related ?? [];
  const youtubeQuery = [concert.artists.join(" "), concert.venue, concert.date, "live concert"].filter(Boolean).join(" ");
  const youtubeUrl = `https://www.youtube.com/results?${new URLSearchParams({ search_query: youtubeQuery })}`;
  const sameDateUrl = `/search?${new URLSearchParams({ date_from: concert.date, date_to: concert.date })}`;

  return (
    <div className="kx-concert-details">
      <div className="kx-library-filters">
        <span className="kx-library-total">{concertDetails(concert)}</span>
        <div className="kx-chiprow">
          {setlistUrl && <a className="kx-chip" href={setlistUrl} target="_blank" rel="noopener">Setlist on setlist.fm ↗</a>}
          {concert.artists.length > 0 && <a className="kx-chip" href={youtubeUrl} target="_blank" rel="noreferrer">Find videos on YouTube ↗</a>}
        </div>
      </div>
      {setlist && setlist.sets.some(set => set.song.length) && (
        <details className="kx-concert-section">
          <summary>Setlist</summary>
          {setlist.sets.map((set, index) => (
            <section key={index}>
              {(set.name || set.encore) && <h3>{set.name || `Encore ${set.encore}`}</h3>}
              <ol>{set.song.map((song, position) => <li key={position}>{song.name}{song.info && <small> · {song.info}</small>}</li>)}</ol>
            </section>
          ))}
        </details>
      )}
      <details className="kx-concert-section">
        <summary>More from this date</summary>
        {isPending && <p role="status">Finding photos and videos…</p>}
        {isError && <p>Same-day suggestions could not be loaded.</p>}
        <div className="kx-concert-related">
          {related.map(photo => (
            <button key={photo.photo_id} type="button" aria-label={`Open ${photo.photo_title}`}
              onClick={() => openLightbox(photo.photo_id, related.map(item => ({ ...item, thumb_url: thumbUrl(item) })))}>
              <OptimizedPhoto photoId={photo.photo_id} video={photo.media_kind === "video"} />
            </button>
          ))}
        </div>
        {data && !related.length && <p>No other library items dated this day.</p>}
        <Link href={sameDateUrl} className="kx-connection-help">Browse all media from this date</Link>
      </details>
    </div>
  );
}
