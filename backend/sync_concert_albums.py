#!/usr/bin/env python3
"""Match recent venue listings to already indexed NAS media."""
from __future__ import annotations

import argparse
from collections import Counter
from contextlib import closing
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
import html
import json
import math
import os
import re
import subprocess
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

import psycopg2
from psycopg2.extras import RealDictCursor

from storage.local import LocalStorageProvider


DELTA_CENTER = "Delta Center, Salt Lake City, Utah"
DELTA_ZONE = ZoneInfo("America/Denver")
DELTA_ORIGIN = "https://www.deltacenter.com"
DELTA_FEED = DELTA_ORIGIN + "/wp-json/delta-center/v1/events/"
VENUE_TIME = re.compile(
    r'class="mec-single-event-time".*?<abbr[^>]*>\s*(\d{1,2}:\d{2}\s*[ap]m)\s*</abbr>',
    re.DOTALL | re.IGNORECASE,
)
META_MODEL = "Meta Smart Glasses"
CANDIDATE_LIMIT = 512


@dataclass(frozen=True)
class Concert:
    day: date
    name: str
    url: str
    starts_at: datetime

    @property
    def slug(self):
        title = re.sub(r"[^a-z0-9]+", "-", self.name.casefold()).strip("-")
        return f"concert-{self.day}-{title}"


def read_url(url):
    request = Request(url, headers={"User-Agent": "KindredPhotos/1.0"})
    with urlopen(request, timeout=15) as response:
        if urlsplit(response.url).netloc != urlsplit(DELTA_ORIGIN).netloc:
            raise ValueError("Unexpected concert calendar host")
        limit = 4 * 1024 * 1024
        result = response.read(limit + 1)
        if len(result) > limit:
            raise ValueError("Concert calendar response exceeds 4 MB")
        return result.decode("utf-8")


def concerts(since, through):
    listings = [
        (date.fromisoformat(row["start_date"]), row)
        for row in json.loads(read_url(DELTA_FEED))
        if "Concert" in row.get("categories", ())
    ]
    nights = Counter(day for day, _ in listings)
    for day, row in listings:
        if not since <= day <= through or nights[day] != 1:
            continue
        url = row["link"]
        if not url.startswith(DELTA_ORIGIN + "/events/"):
            continue
        match = VENUE_TIME.search(read_url(url))
        if match is None:
            print(f"{day} {row['title']}: no published start time", flush=True)
            continue
        starts_at = datetime.combine(day, datetime.strptime(match[1].upper(), "%I:%M %p").time(), DELTA_ZONE)
        yield Concert(day, html.unescape(row["title"]), url, starts_at)


def candidate_rows(cursor, show, attended):
    # Some older ingesters stored local wall time as UTC. Use both windows
    # to find candidates, then check the original's timestamp before matching.
    start = show.starts_at - timedelta(minutes=90)
    end = show.starts_at + timedelta(hours=4)
    cursor.execute("""
        SELECT p.id::text AS photo_id, p.original_filename, p.media_kind,
               p.latitude, p.longitude, p.taken_at, n.provider_key,
               EXISTS (SELECT 1 FROM albums a JOIN album_photos ap ON ap.album_id = a.id
                       WHERE a.slug=%s AND ap.photo_id=p.id) AS already_in_album
        FROM photos p
        JOIN photo_copies n ON n.photo_id=p.id AND n.provider='nas' AND n.status='available'
        WHERE ((p.taken_at >= %s AND p.taken_at < %s)
                OR (p.taken_at >= %s AND p.taken_at < %s))
          AND n.provider_key IS NOT NULL
          AND (
            (p.latitude BETWEEN 40.7658 AND 40.7708 AND p.longitude BETWEEN -111.9041 AND -111.8981)
            OR (%s AND p.latitude IS NULL AND p.longitude IS NULL)
          )
          AND COALESCE(p.junk_classification, '') NOT IN ('screenshot','receipt','document','code','blank')
        LIMIT %s
    """, (show.slug, start, end, start.replace(tzinfo=timezone.utc),
          end.replace(tzinfo=timezone.utc), attended, CANDIDATE_LIMIT + 1))
    rows = cursor.fetchall()
    if len(rows) > CANDIDATE_LIMIT:
        raise ValueError(f"Too many candidate files for {show.name} on {show.day}")
    return start, end, rows


def read_metadata(storage, rows):
    sources = {}
    for row in rows:
        path = storage.resolve_local_path(row["provider_key"])
        if path:
            sources.setdefault(str(path), []).append(row)
    files = list(sources)
    for offset in range(0, len(files), 32):
        result = subprocess.run(
            ["exiftool", "-j", "-Model", "-DateTimeOriginal", "-OffsetTimeOriginal",
             "-CreationDate", "-CreateDate", *files[offset:offset + 32]],
            capture_output=True, text=True, timeout=90,
        )
        if not result.stdout.strip():
            raise RuntimeError(f"ExifTool returned no metadata (exit code {result.returncode})")
        for metadata in json.loads(result.stdout):
            if metadata.get("Error"):
                continue
            for row in sources[metadata["SourceFile"]]:
                yield row, metadata


def capture_time(metadata, kind):
    if kind == "video":
        value = metadata.get("CreationDate") or metadata.get("CreateDate")
        default_zone = timezone.utc
    else:
        value = metadata.get("DateTimeOriginal")
        if value and metadata.get("OffsetTimeOriginal"):
            value += metadata["OffsetTimeOriginal"]
        default_zone = DELTA_ZONE
    if not value:
        return None
    # ExifTool emits EXIF-style dates and either an offset or a trailing Z.
    iso = value[:10].replace(":", "-") + value[10:]
    try:
        moment = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=default_zone)


def at_venue(row):
    if row["latitude"] is None or row["longitude"] is None:
        return False
    north = (row["latitude"] - 40.76831) * 111_195
    east = (row["longitude"] + 111.90111) * 111_195 * math.cos(math.radians(40.76831))
    return math.hypot(north, east) <= 220


def preference(row):
    return (not row["already_in_album"], not row["provider_key"].startswith("library/"), row["photo_id"])


def choose_media(records, start, end, attended):
    venue = {}
    glasses = {}
    for row, metadata in records:
        kind = row["media_kind"]
        model = metadata.get("Model")
        captured = capture_time(metadata, kind)
        nearby = at_venue(row)
        if captured is None and nearby:
            # Some Live Photo companion MOVs carry no useful capture tags.
            # Keep the catalog timestamp only if its local or wall-clock
            # representation lands in the show window and GPS confirms it.
            stored = row["taken_at"]
            wall = stored.astimezone(timezone.utc).replace(tzinfo=DELTA_ZONE)
            captured = stored if start <= stored < end else wall
        if captured is None or not start <= captured < end:
            continue
        if not nearby and (not attended or model != META_MODEL
                           or row["latitude"] is not None or row["longitude"] is not None):
            continue
        name = row["original_filename"] or row["photo_id"]
        key = (kind, name.casefold(), int(captured.timestamp()))
        item = (row, model)
        target = venue if nearby else glasses
        source = target.get(key)
        if source is None or preference(row) < preference(source[0]):
            target[key] = item
    if len(venue) < 3 and not attended:
        return []
    # Put a still first so a new album uses a photo as its cover when possible.
    return sorted((glasses | venue).values(), key=lambda item: (
        item[0]["media_kind"] != "photo", preference(item[0]),
    ))


def save_album(cursor, show, media):
    cursor.execute("""
        INSERT INTO albums (slug, name, description, concert_date, concert_artists, concert_venue, cover_photo_id)
        VALUES (%s,%s,%s,%s,%s,%s,%s)
        ON CONFLICT (slug) DO NOTHING
        RETURNING id
    """, (show.slug, show.name, f"{DELTA_CENTER}. Event details: {show.url}",
          show.day, [show.name], DELTA_CENTER, media[0][0]["photo_id"]))
    album = cursor.fetchone()
    if album is None:
        cursor.execute("SELECT id FROM albums WHERE slug=%s AND concert_date=%s", (show.slug, show.day))
        album = cursor.fetchone()
        if album is None:
            raise ValueError(f"Album slug {show.slug} is already taken")
    cursor.execute("""
        INSERT INTO album_photos (album_id, photo_id)
        SELECT %s, unnest(%s::uuid[])
        ON CONFLICT (album_id, photo_id) DO NOTHING
    """, (album["id"], [row["photo_id"] for row, _ in media]))
    return str(album["id"]), cursor.rowcount


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--attended", type=date.fromisoformat, action="append", default=[],
                        help="Also match Meta glasses files without GPS for this confirmed Delta Center date")
    parser.add_argument("--date", type=date.fromisoformat, help="Only match concerts on this date")
    args = parser.parse_args()
    today = datetime.now(DELTA_ZONE).date()
    shows = list(concerts(args.date or today - timedelta(days=14), args.date or today))
    storage = LocalStorageProvider(os.environ["PHOTO_STORAGE_ROOT"], os.environ["PHOTO_LIBRARY_ROOT"])
    with closing(psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=10,
                                 options="-c statement_timeout=20000 -c lock_timeout=3000")) as connection:
        connection.set_session(readonly=not args.apply)
        for show in shows:
            attended = show.day in args.attended
            with connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
                start, end, rows = candidate_rows(cursor, show, attended)
            media = choose_media(read_metadata(storage, rows), start, end, attended)
            counts = Counter(f"{model or 'Unknown camera'} / {row['media_kind']}" for row, model in media)
            report = dict(date=show.day.isoformat(), concert=show.name, matched=len(media), cameras=dict(counts))
            if args.apply and media:
                with connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
                    cursor.execute("SELECT pg_advisory_xact_lock(hashtext(%s), 1)", (show.slug,))
                    report["album_id"], report["added"] = save_album(cursor, show, media)
            print(json.dumps(report), flush=True)


if __name__ == "__main__":
    main()
