"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { AlbumCard, albumsQuery, isPerformanceAlbum, type Album, type Concert } from "@/components/kx/album-card";
import { KxErrorBanner } from "@/components/kx/states";

export function MusicalEventsBrowser() {
  const [filter, setFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const query = useQuery(albumsQuery);
  const datedAlbums = useMemo(() => (query.data?.albums ?? [])
    .filter((album): album is Album & { concert: Concert } => Boolean(album.concert))
    .sort((a, b) => b.concert.date.localeCompare(a.concert.date) || a.name.localeCompare(b.name)), [query.data]);
  const performances = datedAlbums.filter(album => isPerformanceAlbum(album.name));
  const concerts = datedAlbums.filter(album => !isPerformanceAlbum(album.name));
  const search = filter.trim().toLocaleLowerCase();
  const matches = concerts.filter(({ concert, name }) =>
    (!from || concert.date >= from) && (!to || concert.date <= to)
    && [name, ...concert.artists, concert.venue].some(value => value?.toLocaleLowerCase().includes(search)));

  return (
    <>
      <nav className="kx-chiprow" aria-label="Music events">
        <Link href="#concerts" className="kx-chip">Concerts</Link>
        <Link href="#performances" className="kx-chip">Performances</Link>
      </nav>
      <section id="concerts" aria-labelledby="concerts-heading" className="kx-music-events">
        <h2 id="concerts-heading">Concerts</h2>
        <div className="kx-date-filter" aria-label="Concert filters" role="group">
          <label>Artist, venue, or concert<input className="kx-input" value={filter} onChange={event => setFilter(event.target.value)} /></label>
          <label>From<input className="kx-input" type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} /></label>
          <label>To<input className="kx-input" type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></label>
          {(filter || from || to) && <button className="kx-button" onClick={() => { setFilter(""); setFrom(""); setTo(""); }}>Clear filters</button>}
        </div>
        {query.error && <KxErrorBanner detail={query.error.message} onRetry={() => void query.refetch()} />}
        {query.isPending && <p role="status">Opening concerts…</p>}
        {query.isSuccess && !matches.length && <p className="kx-lede">{concerts.length ? "No concerts match these filters." : "Concert albums will appear here."}</p>}
        <div className="kx-album-cards">
          {matches.map(album => <AlbumCard key={album.id} album={album} />)}
        </div>
      </section>
      <section id="performances" aria-labelledby="performances-heading" className="kx-music-events">
        <h2 id="performances-heading">Performances</h2>
        {query.isSuccess && !performances.length && <p className="kx-lede">Recitals and singers’ performances will appear here.</p>}
        <div className="kx-album-cards">
          {performances.map(album => <AlbumCard key={album.id} album={album} />)}
        </div>
      </section>
    </>
  );
}
