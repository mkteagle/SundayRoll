#!/usr/bin/env python3
"""Fill thumbnail badge durations by probing NAS originals without rendering."""
from __future__ import annotations

import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import fcntl
import os
from pathlib import Path
import subprocess
import time

import psycopg2
from psycopg2.extras import execute_values

from discover_nas_library import save_status
from storage.local import LocalStorageProvider
import throttle
from video_preview import VideoPreviewError, probe_duration
from worker_priority import read_status


PENDING = """
    SELECT p.id::text, p.created_at, n.provider_key, n.updated_at
    FROM photos p
    JOIN photo_copies n ON n.photo_id=p.id AND n.provider='nas' AND n.status='available'
    WHERE p.media_kind='video' AND (p.duration_seconds IS NULL OR p.duration_seconds <= 0)
      AND n.provider_key IS NOT NULL
"""
BATCH_SIZE = 96
RECENT_INTERVAL = 300
FULL_INTERVAL = 24 * 3600


def duration(storage, row):
    photo_id, _, key, source_revision = row
    try:
        path = storage.resolve_local_path(key)
        if path is not None:
            before = path.stat()
            seconds = probe_duration(path, timeout=15)
            after = path.stat()
            if seconds and (before.st_size, before.st_mtime_ns) == (after.st_size, after.st_mtime_ns):
                return photo_id, seconds, key, source_revision
    except (OSError, ValueError, VideoPreviewError, subprocess.TimeoutExpired):
        pass
    return None


def probe_batch(connection, pool, storage, rows, status, *, apply):
    if not rows:
        return
    if apply:
        asyncio.run(throttle.wait_for_capacity())
    updates = [item for item in pool.map(lambda row: duration(storage, row), rows) if item is not None]
    saved = 0
    if updates and apply:
        with connection, connection.cursor() as cursor:
            updated = execute_values(cursor, """
                UPDATE photos p SET duration_seconds=v.seconds::double precision, updated_at=now()
                FROM (VALUES %s) AS v(photo_id,seconds,provider_key,source_revision)
                WHERE p.id=v.photo_id::uuid AND (p.duration_seconds IS NULL OR p.duration_seconds <= 0)
                  AND EXISTS (
                    SELECT 1 FROM photo_copies n
                    WHERE n.photo_id=p.id AND n.provider='nas' AND n.status='available'
                      AND n.provider_key=v.provider_key AND n.updated_at=v.source_revision::timestamptz
                  )
                RETURNING p.id
            """, updates, fetch=True)
            saved = len(updated)
    status["saved"] += saved
    status["found"] += len(updates)
    status["unreadable"] += len(rows) - len(updates)


def priority_videos(connection, events_only, marker):
    priority = """
        SELECT ap.photo_id FROM album_photos ap
        JOIN albums a ON a.id=ap.album_id
        JOIN photos p ON p.id=ap.photo_id
        WHERE a.concert_date IS NOT NULL AND p.media_kind='video'
          AND (p.duration_seconds IS NULL OR p.duration_seconds <= 0)
    """
    if not events_only:
        priority += """
            UNION
            SELECT id FROM photos
            WHERE media_kind='video' AND created_at>=now()-interval '7 days'
              AND (duration_seconds IS NULL OR duration_seconds <= 0)
        """
    return next_batch(connection, marker, filter_sql=f" AND p.id IN ({priority})")


def next_batch(connection, marker, *, filter_sql=""):
    bounds = " AND (p.created_at,p.id)<(%s::timestamptz,%s::uuid)" if marker else ""
    parameters = (*marker, BATCH_SIZE) if marker else (BATCH_SIZE,)
    with connection, connection.cursor() as cursor:
        cursor.execute(PENDING + filter_sql + bounds + " ORDER BY p.created_at DESC,p.id DESC LIMIT %s",
                       parameters)
        return cursor.fetchall()


def last_position(rows):
    return [rows[-1][1].isoformat(), rows[-1][0]]


def run(args, status):
    storage = LocalStorageProvider(os.environ["PHOTO_STORAGE_ROOT"], os.environ["PHOTO_LIBRARY_ROOT"])
    with closing(psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=10,
                                 options="-c statement_timeout=30000 -c lock_timeout=4000")) as db, \
            ThreadPoolExecutor(max_workers=args.workers) as pool:
        def process(rows):
            probe_batch(db, pool, storage, rows, status, apply=args.apply)

        db.set_session(readonly=not args.apply)
        refresh_at = 0.0
        while True:
            if (args.apply or args.events_only) and time.monotonic() >= refresh_at:
                marker = None
                while rows := priority_videos(db, args.events_only, marker):
                    process(rows)
                    marker = last_position(rows)
                    if args.apply:
                        save_status(args.status, status)
                refresh_at = time.monotonic() + RECENT_INTERVAL
            if args.events_only or (
                not status.get("cursor") and time.time() - status.get("finished_at", 0) < FULL_INTERVAL
            ):
                return
            rows = next_batch(db, status.get("cursor"))
            if not rows:
                status.update(cursor=None, finished_at=time.time())
                return
            process(rows)
            status["cursor"] = last_position(rows)
            if args.apply:
                save_status(args.status, status)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Save durations and checkpoint progress")
    parser.add_argument("--status", type=Path, help="Checkpoint file, required with --apply")
    parser.add_argument("--workers", type=int, choices=range(1, 5), default=2)
    parser.add_argument("--events-only", action="store_true")
    args = parser.parse_args()
    if not args.apply:
        status = dict(saved=0, found=0, unreadable=0)
        run(args, status)
        print(f"Video durations found: {status['found']}; unreadable attempts: {status['unreadable']}")
        return
    if args.status is None:
        parser.error("--apply requires --status")
    args.status.parent.mkdir(parents=True, exist_ok=True)
    with args.status.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        previous = read_status(args.status)
        status = {key: previous[key] for key in ("saved", "unreadable", "cursor", "finished_at") if key in previous}
        status.setdefault("saved", 0)
        status.setdefault("unreadable", 0)
        status["found"] = 0
        status["running"] = True
        save_status(args.status, status)
        try:
            run(args, status)
        finally:
            status["running"] = False
            save_status(args.status, status)
        print(f"Video durations saved: {status['saved']}; unreadable attempts: {status['unreadable']}", flush=True)


if __name__ == "__main__":
    main()
