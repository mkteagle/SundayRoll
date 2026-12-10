"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { BACKEND, fmt } from "@/lib/constants";
import { KxErrorBanner } from "@/components/kx/states";
import { useKxUi } from "@/components/kx/ui-state";
import { AlbumCard, albumsQuery, eventSection, newestAlbumFirst } from "@/components/kx/album-card";
import { useUser } from "@/lib/use-user";
import { ScrollLoad } from "@/components/kx/scroll-load";
import { AlbumNavigation } from "@/components/kx/album-navigation";

const ALBUM_BATCH_SIZE = 24;

type FlickrImport = { albums: number; matched_items: number; unmatched_items: number; skipped_small_albums?: number };

export default function AlbumsPage() {
  const [filter, setFilter] = useState("");
  const [visible, setVisible] = useState(ALBUM_BATCH_SIZE);
  const { setUploadOpen } = useKxUi();
  const { isAdmin } = useUser();
  const queryClient = useQueryClient();
  const query = useQuery(albumsQuery);
  const flickrImport = useMutation({
    mutationFn: async (): Promise<FlickrImport> => {
      const response = await fetch(`${BACKEND}/albums/import-flickr`, { method: "POST" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(typeof body?.detail === "string" ? body.detail : "Flickr albums could not be imported.");
      }
      return response.json();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["kx-albums"] }),
  });
  const search = filter.trim().toLocaleLowerCase();
  const albums = useMemo(() => (query.data?.albums ?? [])
    .filter(album => eventSection(album) === null && album.name.toLocaleLowerCase().includes(search))
    .sort(newestAlbumFirst), [query.data, search]);
  const imported = flickrImport.data;
  const skippedAlbums = imported?.skipped_small_albums ?? 0;

  return (
    <main className="kx-page">
      <div className="kx-pagehead">
        <h1 className="kx-title">Albums</h1>
        <div className="kx-pagehead-pills" style={{ marginLeft: "auto" }}>
          {isAdmin && (
            <button className="kx-button" disabled={flickrImport.isPending} onClick={() => flickrImport.mutate()}>
              {flickrImport.isPending ? "Importing…" : "Import Flickr albums"}
            </button>
          )}
          <button className="kx-button primary" onClick={() => setUploadOpen(true)}>Add to an album</button>
        </div>
      </div>
      <AlbumNavigation active="Albums" />
      {flickrImport.error && <KxErrorBanner detail={flickrImport.error.message} onRetry={() => flickrImport.mutate()} />}
      {imported && (
        <p role="status" className="kx-lede">
          {imported.albums > 0
            ? `Synced ${fmt.format(imported.albums)} Flickr albums with ${fmt.format(imported.matched_items)} matched items.`
            : skippedAlbums === 0 ? "No Flickr albums found." : null}
          {skippedAlbums > 0 && ` ${fmt.format(skippedAlbums)} Flickr ${skippedAlbums === 1 ? "album has" : "albums have"} fewer than two matched items.`}
          {imported.unmatched_items > 0 && ` ${fmt.format(imported.unmatched_items)} album items have no match in your library.`}
        </p>
      )}
      <input className="kx-input" aria-label="Find an album" placeholder="Find an album…" value={filter}
        onChange={event => { setFilter(event.target.value); setVisible(ALBUM_BATCH_SIZE); }} style={{ maxWidth: 360, marginBottom: 24 }} />
      {query.error && <KxErrorBanner detail={query.error.message} onRetry={() => void query.refetch()} />}
      {query.isPending && <p role="status">Opening your albums…</p>}
      {!query.isPending && !query.error && !albums.length && (
        <p className="kx-lede">{filter ? "No albums match that name." : "Your albums will appear here. Add photos to create your first one."}</p>
      )}
      <div className="kx-album-cards">
        {albums.slice(0, visible).map(album => <AlbumCard key={album.id} album={album} />)}
      </div>
      {visible < albums.length && <ScrollLoad onReach={() => setVisible(value => value + ALBUM_BATCH_SIZE)} />}
    </main>
  );
}
