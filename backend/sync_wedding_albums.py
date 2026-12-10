#!/usr/bin/env python3
"""Build wedding albums from explicitly named folders already in the NAS catalog."""
from __future__ import annotations

import argparse
from collections import defaultdict
from contextlib import closing
from datetime import date
import json
import os
from pathlib import Path, PurePosixPath
import re

import psycopg2
from psycopg2.extras import RealDictCursor


WEDDING = re.compile(r"\bwedding\b", re.I)
OTHER = re.compile(r"\b(?:anniversary|planning|invitations?|gowns?|dresses|rings?|ideas|inspiration|showers?)\b", re.I)
YEAR_FIRST = re.compile(r"^(\d{4})[. _-](\d{1,2})[. _-](\d{1,2})(?:[. _-]+|$)")
MONTH_FIRST = re.compile(r"^(\d{1,2})[. _-](\d{1,2})[. _-](\d{2}|\d{4})(?:[. _-]+|$)")
DAY_PREFIX = re.compile(r"^(\d{1,2})\s*[-–]\s*")


def slugify(name):
    return re.sub(r"[^a-z0-9]+", "-", name.casefold()).strip("-")


def wedding_folder(parts):
    for index in range(len(parts) - 1, -1, -1):
        name = parts[index]
        if not WEDDING.search(name) or OTHER.search(name):
            continue
        first = YEAR_FIRST.match(name)
        second = MONTH_FIRST.match(name)
        prefix = DAY_PREFIX.match(name)
        folder = parts[:index + 1]
        try:
            if first:
                return folder, name[first.end():].strip(), date(*(int(part) for part in first.groups()))
            if second:
                month, day, year = map(int, second.groups())
                if year < 100:
                    year += 1900 if year >= 70 else 2000
                return folder, name[second.end():].strip(), date(year, month, day)
            if prefix and index >= 2 and re.fullmatch(r"\d{4}", parts[index - 2]):
                month = re.match(r"^(\d{1,2})\s", parts[index - 1])
                if month:
                    return folder, name[prefix.end():].strip(), date(
                        int(parts[index - 2]), int(month[1]), int(prefix[1]),
                    )
        except ValueError:
            continue
        return folder, name, None
    return None


def folder_candidates(cursor, source_key):
    cursor.execute(r"""
        WITH matched_folders AS MATERIALIZED (
            SELECT photo_id, relative_path, byte_size, preview_ready_at
            FROM nas_source_files
            WHERE source_key=%s AND relative_path ~* '(^|/)[^/]*\mwedding\M[^/]*/'
        )
        SELECT p.id::text, p.original_filename, p.taken_at, p.media_kind, f.relative_path,
               f.byte_size, f.preview_ready_at
        FROM matched_folders f JOIN photos p ON p.id=f.photo_id
        WHERE COALESCE(p.junk_classification, '') NOT IN ('screenshot','receipt','document','code','blank')
          AND EXISTS (SELECT 1 FROM photo_copies n WHERE n.photo_id=p.id AND n.status='available')
    """, (source_key,))
    return cursor.fetchall()


def scene_candidates(cursor, source_key, reviewed_dates):
    cursor.execute("""
        SELECT p.id::text, p.original_filename, p.taken_at, p.media_kind, f.relative_path,
               f.byte_size, f.preview_ready_at
        FROM ugreen_category_photos u JOIN photos p ON p.id=u.photo_id
        JOIN nas_source_files f ON f.photo_id=p.id AND f.source_key=u.source_key
        WHERE u.source_key=%s AND u.source_label='婚礼' AND p.taken_at::date=ANY(%s)
          AND COALESCE(p.junk_classification, '') NOT IN ('screenshot','receipt','document','code','blank')
          AND EXISTS (SELECT 1 FROM photo_copies n WHERE n.photo_id=p.id AND n.status='available')
    """, (source_key, list(reviewed_dates)))
    return cursor.fetchall()


def load_aliases(path):
    if path is None:
        return {}, {}
    rules = json.loads(path.read_text(encoding="utf-8"))
    aliases = {}
    scenes = {}
    groups = {}
    for rule in rules:
        day = date.fromisoformat(rule["date"])
        name = rule["name"].strip()
        slug = rule.get("slug") or f"wedding-{day}-{slugify(name)}"
        group = (slug, day, name)
        if not name or not re.fullmatch(r"[a-z0-9][a-z0-9-]*", slug):
            raise ValueError("Each wedding alias needs a name and a valid album slug")
        if groups.setdefault(slug, group) != group:
            raise ValueError(f"Conflicting wedding details for album {slug}")
        for folder in rule.get("folders", []):
            key = (date.fromisoformat(folder["date"]), slugify(folder["name"]))
            if aliases.setdefault(key, group) != group:
                raise ValueError(f"Wedding folder has conflicting aliases: {key}")
        for scene_day in rule.get("scene_days", []):
            if scenes.setdefault(date.fromisoformat(scene_day), group) != group:
                raise ValueError(f"Wedding scene date has conflicting aliases: {scene_day}")
    return aliases, scenes


def wedding_groups(rows, aliases):
    folders = defaultdict(list)
    for row in rows:
        parts = PurePosixPath(row["relative_path"]).parts[:-1]
        found = wedding_folder(parts)
        if found:
            folders[found].append(row)
    groups = defaultdict(list)
    for (_, name, day), items in folders.items():
        if day is None:
            days = sorted({row["taken_at"].date() for row in items if row["taken_at"]})
            if not days or (days[-1] - days[0]).days > 1:
                continue
            day = days[0]
        key = aliases.get((day, slugify(name)), (f"wedding-{day}-{slugify(name)}", day, name))
        groups[key].extend(items)
    return groups


def select_items(rows, existing):
    def rank(row):
        return row["id"] not in existing, not row["preview_ready_at"], row["relative_path"].casefold(), row["id"]

    selected = []
    fingerprints = set()
    for row in sorted(rows, key=rank):
        name = PurePosixPath(row["original_filename"] or row["relative_path"]).stem.casefold()
        name = re.sub(r"(?:--[0-9a-f]{16}|\s*\(\d+\)|_hevc)+$", "", name)
        kind = row["media_kind"]
        keys = {(kind, name, row["byte_size"])}
        if row["taken_at"]:
            keys.add((kind, name, row["taken_at"].replace(microsecond=0)))
        if fingerprints.isdisjoint(keys):
            selected.append(row)
        fingerprints.update(keys)
    return selected


def sync_wedding(cursor, group, rows, apply):
    slug, day, name = group
    if apply:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtext(%s), 1)", (slug,))
    cursor.execute("SELECT id, concert_date FROM albums WHERE slug=%s", (slug,))
    album = cursor.fetchone()
    existing = set()
    if album:
        if album["concert_date"] not in (None, day):
            raise ValueError(f"Wedding album {slug} already has a different event date")
        cursor.execute("SELECT photo_id::text FROM album_photos WHERE album_id=%s", (album["id"],))
        existing = {row["photo_id"] for row in cursor}
    media = select_items(rows, existing)
    cover = next((row["id"] for row in media if row["media_kind"] == "photo"), media[0]["id"])
    result = dict(slug=slug, event=name, date=day.isoformat(), matched=len(media))
    if apply:
        cursor.execute("""
            INSERT INTO albums (slug,name,cover_photo_id,concert_date)
            VALUES (%s,%s,%s,%s)
            ON CONFLICT (slug) DO UPDATE SET concert_date=EXCLUDED.concert_date,
              cover_photo_id=COALESCE(albums.cover_photo_id,EXCLUDED.cover_photo_id)
            WHERE albums.concert_date IS NULL OR albums.concert_date=EXCLUDED.concert_date
            RETURNING id
        """, (slug, name, cover, day))
        saved = cursor.fetchone()
        if not saved:
            raise ValueError(f"Wedding album {slug} already has a different event date")
        album_id = saved["id"]
        cursor.execute("""
            INSERT INTO album_photos (album_id,photo_id)
            SELECT %s, unnest(%s::uuid[])
            ON CONFLICT (album_id,photo_id) DO NOTHING
        """, (album_id, [row["id"] for row in media]))
        result.update(album_id=str(album_id), added=cursor.rowcount)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--source-key", default="family-photos")
    parser.add_argument("--aliases", type=Path)
    args = parser.parse_args()
    aliases, scenes = load_aliases(args.aliases)
    with closing(psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=10,
                                 options="-c statement_timeout=30000 -c lock_timeout=3000 -c timezone=UTC")) as db:
        db.set_session(readonly=not args.apply)
        with db, db.cursor(cursor_factory=RealDictCursor) as cursor:
            groups = wedding_groups(folder_candidates(cursor, args.source_key), aliases)
            if scenes:
                for row in scene_candidates(cursor, args.source_key, scenes):
                    groups[scenes[row["taken_at"].date()]].append(row)
        for group, rows in sorted(groups.items()):
            with db, db.cursor(cursor_factory=RealDictCursor) as cursor:
                print(json.dumps(sync_wedding(cursor, group, rows, args.apply)), flush=True)


if __name__ == "__main__":
    main()
