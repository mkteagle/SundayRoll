"""Import a verified concert setlist from JSON or from the setlist.fm API."""

import argparse
from contextlib import closing
from datetime import datetime
import json
import os
from pathlib import Path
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


def read_setlists(path, date, venue, artists):
    document = json.loads(path.read_text(encoding="utf-8"))
    if document["date"] != date.isoformat() or document["venue"] != venue:
        raise ValueError("The setlist date or venue differs from the concert album")
    acts = document["performances"]
    names = {act["artist"].casefold() for act in acts}
    if not names or len(names) != len(acts) or not names <= {artist.casefold() for artist in artists}:
        raise ValueError("Setlists must each belong to a different billed artist")
    for act in acts:
        if not act["sets"] or any(not group["song"] or any(not song["name"].strip() for song in group["song"])
                                 for group in act["sets"]):
            raise ValueError("Each set must include at least one named song")
    return document


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("album_slug")
    parser.add_argument("--from-json", type=Path, help="Import a local JSON file with one or more performances")
    parser.add_argument("--apply", action="store_true", help="Save the JSON to the concert album")
    args = parser.parse_args()
    key = os.environ.get("SETLIST_FM_API_KEY")
    if not args.from_json and not key:
        parser.error("SETLIST_FM_API_KEY is required")

    with closing(psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=7)) as db:
        with db, db.cursor() as cursor:
            cursor.execute("""SELECT concert_setlist_url,concert_date,concert_artists,concert_venue FROM albums
                              WHERE slug=%s AND concert_date IS NOT NULL""", (args.album_slug,))
            album = cursor.fetchone()
        if not album:
            parser.error("Concert album not found")
        source_url, date, artists, venue = album
        if args.from_json:
            setlist = read_setlists(args.from_json, date, venue, artists)
        else:
            setlist = fetch_setlist(source_url, key, date, artists)
        if args.apply:
            with db, db.cursor() as cursor:
                cursor.execute("""UPDATE albums SET concert_setlist=
                                      CASE WHEN concert_setlist ? 'clips'
                                          THEN jsonb_build_object('clips', concert_setlist->'clips')
                                          ELSE '{}'::jsonb
                                      END || %s::jsonb,updated_at=now()
                                  WHERE slug=%s AND concert_setlist_url IS NOT DISTINCT FROM %s
                                    AND concert_date=%s AND concert_artists=%s
                                    AND concert_venue IS NOT DISTINCT FROM %s""",
                               (Json(setlist), args.album_slug, source_url, date, artists, venue))
                if cursor.rowcount != 1:
                    raise RuntimeError("Concert details changed during import. Run the import again.")
    print(json.dumps(setlist, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
