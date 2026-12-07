"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BACKEND } from "@/lib/constants";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { useLightbox } from "@/components/photo-lightbox";
import { concertDetails, type Concert } from "./album-card";
import { thumbUrl, type LibraryPhoto } from "./photos";

type Performance = {
  artist: string;
  partial?: boolean;
  sets: { name?: string; encore?: number; song: { name: string; info?: string; tape?: boolean }[] }[];
};

type Setlist = { performances: Performance[] } | Performance;

function ConcertSetlists({ setlist }: { setlist: Setlist }) {
  const performances = ("performances" in setlist ? setlist.performances : [setlist])
    .filter(performance => performance.sets.some(set => set.song.length));
  if (!performances.length) return null;

  return (
    <details className="kx-concert-section" open>
      <summary>{performances.length === 1 ? "Setlist" : "Setlists"}</summary>
      <div className="kx-concert-setlists">
        {performances.map(({ artist, partial, sets }) => {
          let nextSongNumber = 1;
          return (
            <section key={artist} className="kx-concert-setlist">
              <h3>{artist}</h3>
              {partial && <small>Partial setlist</small>}
              <div className="kx-concert-sets">
                {sets.map((set, index) => {
                  const start = nextSongNumber;
                  nextSongNumber += set.song.length;
                  return (
                    <div key={index}>
                      {(set.name || set.encore) && <h4>{set.name || (set.encore === 1 ? "Encore" : `Encore ${set.encore}`)}</h4>}
                      <ol start={start}>
                        {set.song.map((song, position) => (
                          <li key={position}>{song.name}{song.tape && <small> · Recorded</small>}{song.info && <small> · {song.info}</small>}</li>
                        ))}
                      </ol>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </details>
  );
}

export function ConcertDetails({ albumId, concert, description }: { albumId: string; concert: Concert; description?: string }) {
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
  const related = data?.related ?? [];
  const youtubeQuery = [concert.artists.join(" "), concert.venue, concert.date, "live concert"].filter(Boolean).join(" ");
  const youtubeUrl = `https://www.youtube.com/results?${new URLSearchParams({ search_query: youtubeQuery })}`;
  const sameDateUrl = `/search?${new URLSearchParams({ date_from: concert.date, date_to: concert.date })}`;

  return (
    <div className="kx-concert-details">
      <div className="kx-library-filters">
        <span className="kx-library-total">{concertDetails(concert)}</span>
        <div className="kx-chiprow">
          {concert.artists.length > 0 && <a className="kx-chip" href={youtubeUrl} target="_blank" rel="noreferrer">Find videos on YouTube ↗</a>}
        </div>
      </div>
      {description && <p className="kx-concert-description">{description}</p>}
      {setlist && <ConcertSetlists setlist={setlist} />}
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
