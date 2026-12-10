"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { dateParam, replaceFilterParams } from "@/lib/filter-url";
import { BACKEND, fmt } from "@/lib/constants";
import { KxErrorBanner } from "@/components/kx/states";
import { useKxUi } from "@/components/kx/ui-state";
import { AlbumCard, albumDate, albumsQuery, eventSection, newestAlbumFirst } from "@/components/kx/album-card";
import { useUser } from "@/lib/use-user";
import { ScrollLoad } from "@/components/kx/scroll-load";
import { AlbumNavigation } from "@/components/kx/album-navigation";

const ALBUM_BATCH_SIZE = 24;

type FlickrImport = { albums: number; matched_items: number; unmatched_items: number; skipped_small_albums?: number };

export default function AlbumsPage() {
  return <Suspense fallback={<main className="kx-page"><h1 className="kx-title">Albums</h1><p role="status">Opening your albums…</p></main>}>
    <FilteredAlbums />
  </Suspense>;
}

function FilteredAlbums() {
  const filters = useSearchParams();
  const filter = filters.get("q") ?? "";
  const from = dateParam(filters.get("date_from"));
  const to = dateParam(filters.get("date_to"));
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
    .filter(album => {
      if (eventSection(album) || !album.name.toLocaleLowerCase().includes(search)) return false;
      const date = albumDate(album)?.slice(0, 10) ?? "";
      return (!from || date >= from) && (!to || Boolean(date && date <= to));
    })
    .sort(newestAlbumFirst), [query.data, search, from, to]);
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
      <div className="kx-date-filter" role="group" aria-label="Album filters">
        <label>Find an album<input className="kx-input" type="search" value={filter}
          onChange={event => { replaceFilterParams({ q: event.target.value }); setVisible(ALBUM_BATCH_SIZE); }} /></label>
        <label>From<input className="kx-input" type="date" value={from} max={to || undefined}
          onChange={event => { replaceFilterParams({ date_from: event.target.value }); setVisible(ALBUM_BATCH_SIZE); }} /></label>
        <label>To<input className="kx-input" type="date" value={to} min={from || undefined}
          onChange={event => { replaceFilterParams({ date_to: event.target.value }); setVisible(ALBUM_BATCH_SIZE); }} /></label>
        {(filter || from || to) && <button className="kx-button"
          onClick={() => { replaceFilterParams({ q: null, date_from: null, date_to: null }); setVisible(ALBUM_BATCH_SIZE); }}>Clear filters</button>}
      </div>
      {query.error && <KxErrorBanner detail={query.error.message} onRetry={() => void query.refetch()} />}
      {query.isPending && <p role="status">Opening your albums…</p>}
      {!query.isPending && !query.error && !albums.length && (
        <p className="kx-lede">{filter || from || to ? "No albums match these filters." : "Your albums will appear here. Add photos to create your first one."}</p>
      )}
      <div className="kx-album-cards">
        {albums.slice(0, visible).map(album => <AlbumCard key={album.id} album={album} />)}
      </div>
      {visible < albums.length && <ScrollLoad onReach={() => setVisible(value => value + ALBUM_BATCH_SIZE)} />}
    </main>
  );
}
