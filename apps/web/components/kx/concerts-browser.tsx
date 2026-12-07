"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { AlbumCard, albumsQuery, eventSection, type Album, type Concert } from "@/components/kx/album-card";
import { KxErrorBanner } from "@/components/kx/states";

const additionalSections = [
  { id: "performances", label: "Performances", empty: "Recitals and singers’ performances will appear here." },
  { id: "comedy-shows", label: "Comedy Shows", empty: "Comedy shows will appear here." },
  { id: "plays-and-musicals", label: "Plays & Musicals", empty: "Plays and musicals will appear here." },
];

export function MusicalEventsBrowser() {
  const [filter, setFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const query = useQuery(albumsQuery);
  const datedAlbums = useMemo(() => (query.data?.albums ?? [])
    .filter((album): album is Album & { concert: Concert } => Boolean(album.concert))
    .sort((a, b) => b.concert.date.localeCompare(a.concert.date) || a.name.localeCompare(b.name)), [query.data]);
  const concerts = datedAlbums.filter(album => eventSection(album).id === "concerts");
  const search = filter.trim().toLocaleLowerCase();
  const matches = concerts.filter(({ concert, name }) =>
    (!from || concert.date >= from) && (!to || concert.date <= to)
    && [name, ...concert.artists, concert.venue].some(value => value?.toLocaleLowerCase().includes(search)));

  return (
    <>
      <nav className="kx-chiprow" aria-label="Event sections">
        <Link href="#concerts" className="kx-chip">Concerts</Link>
        {additionalSections.map(({ id, label }) => <Link key={id} href={`#${id}`} className="kx-chip">{label}</Link>)}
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
      {additionalSections.map(({ id, label, empty }) => {
        const albums = datedAlbums.filter(album => eventSection(album).id === id);
        return (
          <section key={id} id={id} aria-labelledby={`${id}-heading`} className="kx-music-events">
            <h2 id={`${id}-heading`}>{label}</h2>
            {query.isSuccess && !albums.length && <p className="kx-lede">{empty}</p>}
            <div className="kx-album-cards">
              {albums.map(album => <AlbumCard key={album.id} album={album} />)}
            </div>
          </section>
        );
      })}
    </>
  );
}
