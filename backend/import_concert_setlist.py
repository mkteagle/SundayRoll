"""Fetch a verified concert's setlist as JSON using the official setlist.fm API."""

import argparse
from contextlib import closing
from datetime import datetime
import json
import os
import re
from urllib.request import Request, urlopen

import psycopg2
from psycopg2.extras import Json


SETLIST_URL = re.compile(r"https://www\.setlist\.fm/setlist/[^?#]+-([0-9a-f]+)\.html")


def fetch_setlist(source_url, key, date, artists):
    match = SETLIST_URL.fullmatch(source_url or "")
    if not match:
        raise ValueError("The album needs a verified setlist.fm concert URL")
    request = Request(
        f"https://api.setlist.fm/rest/1.0/setlist/{match[1]}",
        headers={"Accept": "application/json", "x-api-key": key, "User-Agent": "Kindred Photos"},
    )
    with urlopen(request, timeout=15) as response:
        payload = json.load(response)
    artist = payload["artist"]["name"]
    event_date = datetime.strptime(payload["eventDate"], "%d-%m-%Y").date()
    if payload["url"] != source_url or event_date != date or artist.casefold() not in {a.casefold() for a in artists}:
        raise ValueError("The returned URL, date, or artist differs from the album's verified concert")
    return {
        "url": payload["url"],
        "artist": artist,
        "date": event_date.isoformat(),
        "venue": payload["venue"]["name"],
        "sets": payload["sets"]["set"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("album_slug")
    parser.add_argument("--apply", action="store_true", help="Save the JSON to the concert album")
    args = parser.parse_args()
    key = os.environ.get("SETLIST_FM_API_KEY")
    if not key:
        parser.error("SETLIST_FM_API_KEY is required")

    with closing(psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=7)) as db:
        with db, db.cursor() as cursor:
            cursor.execute("""SELECT concert_setlist_url,concert_date,concert_artists FROM albums
                              WHERE slug=%s AND concert_date IS NOT NULL""", (args.album_slug,))
            album = cursor.fetchone()
        if not album:
            parser.error("Concert album not found")
        source_url, date, artists = album
        setlist = fetch_setlist(source_url, key, date, artists)
        if args.apply:
            with db, db.cursor() as cursor:
                cursor.execute("""UPDATE albums SET concert_setlist=%s,updated_at=now()
                                  WHERE slug=%s AND concert_setlist_url=%s
                                    AND concert_date=%s AND concert_artists=%s""",
                               (Json(setlist), args.album_slug, source_url, date, artists))
                if cursor.rowcount != 1:
                    raise RuntimeError("Concert details changed during import. Run the import again.")
    print(json.dumps(setlist, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
