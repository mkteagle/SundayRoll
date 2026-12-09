"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { AlbumCard, albumsQuery, eventSection, type Album, type EventCategory } from "@/components/kx/album-card";
import { KxErrorBanner } from "@/components/kx/states";
import { EventPagination, EVENT_PAGE_SIZE } from "@/components/kx/event-pagination";

function eventDate(album: Album) {
  return album.event_date ?? album.concert?.date ?? "";
}

export function EventAlbumsBrowser({ category }: { category: EventCategory }) {
  const [filter, setFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const query = useQuery(albumsQuery);
  const albums = useMemo(() => (query.data?.albums ?? [])
    .filter(album => eventSection(album)?.id === category)
    .sort((a, b) => eventDate(b).localeCompare(eventDate(a)) || a.name.localeCompare(b.name)),
  [category, query.data]);
  const search = filter.trim().toLocaleLowerCase();
  const matches = albums.filter(album => {
    const date = eventDate(album);
    return (!from || (date && date >= from)) && (!to || (date && date <= to))
      && [album.name, ...(album.concert?.artists ?? []), album.concert?.venue].some(value => value?.toLocaleLowerCase().includes(search));
  });
  const currentPage = Math.min(page, Math.max(0, Math.ceil(matches.length / EVENT_PAGE_SIZE) - 1));

  return (
    <>
      <div className="kx-date-filter" aria-label="Event filters" role="group">
        <label>Find an event<input className="kx-input" type="search" value={filter} onChange={event => { setFilter(event.target.value); setPage(0); }} /></label>
        {albums.some(eventDate) && <>
          <label>From<input className="kx-input" type="date" value={from} max={to || undefined} onChange={event => { setFrom(event.target.value); setPage(0); }} /></label>
          <label>To<input className="kx-input" type="date" value={to} min={from || undefined} onChange={event => { setTo(event.target.value); setPage(0); }} /></label>
        </>}
        {(filter || from || to) && <button className="kx-button" onClick={() => { setFilter(""); setFrom(""); setTo(""); setPage(0); }}>Clear filters</button>}
      </div>
      {query.error && <KxErrorBanner detail={query.error.message} onRetry={() => void query.refetch()} />}
      {query.isPending && <p role="status">Opening events…</p>}
      {query.isSuccess && !matches.length && <p className="kx-lede">{albums.length ? "No events match these filters." : "No events in this category yet."}</p>}
      <div className="kx-album-cards">
        {matches.slice(currentPage * EVENT_PAGE_SIZE, (currentPage + 1) * EVENT_PAGE_SIZE).map(album =>
          <AlbumCard key={album.id} album={album} />)}
      </div>
      <EventPagination page={currentPage} count={matches.length} onChange={setPage} />
    </>
  );
}
