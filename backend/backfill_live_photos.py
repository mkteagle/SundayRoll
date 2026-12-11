#!/usr/bin/env python3
"""Find Apple Live Photo movies in NAS metadata without decoding media."""
from __future__ import annotations

import argparse
import asyncio
from contextlib import closing
import fcntl
import json
import os
from pathlib import Path
import subprocess

import psycopg2
from psycopg2.extras import execute_values

from live_photos import content_identifier
from storage.local import LocalStorageProvider
from throttle import wait_for_capacity

BATCH_SIZE = 160


def next_batch(connection, cursor, *, short):
    duration = ("p.duration_seconds <= 6" if short else
                "(p.duration_seconds > 6 OR p.duration_seconds IS NULL)")
    bound = "" if cursor is None else "AND (p.created_at, p.id) < (%s, %s)"
    args = (() if cursor is None else cursor) + (BATCH_SIZE,)
    with connection, connection.cursor() as db:
        db.execute(f"""
            SELECT p.id::text, p.created_at, n.provider_key, n.updated_at
            FROM photos p JOIN photo_copies n ON n.photo_id = p.id
            WHERE p.media_kind = 'video' AND p.live_photo_content_id IS NULL
              AND n.provider = 'nas' AND n.status = 'available'
              AND lower(right(n.provider_key, 4)) IN ('.mov', '.mp4', '.m4v')
              AND {duration} {bound}
            ORDER BY p.created_at DESC, p.id DESC LIMIT %s
        """, args)
        return db.fetchall()


def fingerprint(path):
    result = path.stat()
    return result.st_size, result.st_mtime_ns, result.st_ino


def output_identifiers(payload):
    return {row["SourceFile"]: content_identifier(row.get("ContentIdentifier"))
            for row in payload if isinstance(row, dict) and "SourceFile" in row}


def identify(storage, rows):
    targets = {}
    for photo_id, _, key, revision in rows:
        try:
            path = storage.resolve_local_path(key)
            if path is not None:
                targets.setdefault(str(path), []).append((photo_id, key, revision, fingerprint(path)))
        except OSError:
            continue
    if not targets:
        return [], len(rows)
    result = subprocess.run(["exiftool", "-j", "-s", "-Keys:ContentIdentifier", *targets],
                            capture_output=True, text=True, timeout=75, check=False)
    if not result.stdout:
        return [], len(rows)
    payload = json.loads(result.stdout)
    identifiers = output_identifiers(payload)
    usable = {row["SourceFile"] for row in payload if "SourceFile" in row and "Error" not in row}
    confirmed = []
    checked = 0
    for path, records in targets.items():
        if path not in usable:
            continue
        found = identifiers.get(path)
        try:
            after = fingerprint(Path(path))
        except OSError:
            continue
        for photo_id, key, revision, stamp in records:
            if stamp == after:
                checked += 1
                if found:
                    confirmed.append((photo_id, found, key, revision))
    return confirmed, len(rows) - checked


def save(connection, confirmed):
    if not confirmed:
        return 0
    with connection, connection.cursor() as cursor:
        rows = execute_values(cursor, """
            UPDATE photos p SET live_photo_content_id = v.content_id::uuid
            FROM (VALUES %s) AS v(photo_id,content_id,provider_key,source_revision)
            WHERE p.id = v.photo_id::uuid AND p.media_kind = 'video'
              AND p.live_photo_content_id IS NULL
              AND EXISTS (
                  SELECT 1 FROM photo_copies n
                  WHERE n.photo_id=p.id AND n.provider='nas' AND n.status='available'
                    AND n.provider_key=v.provider_key AND n.updated_at=v.source_revision::timestamptz
              )
            RETURNING p.id
        """, confirmed, fetch=True)
        return len(rows)


def save_checkpoint(path, totals, short, cursor):
    if path is not None:
        draft = path.with_suffix(".tmp")
        draft.write_text(json.dumps({**totals, "short": short, "cursor": cursor}, default=str))
        draft.replace(path)


async def run(args, state=None):
    storage = LocalStorageProvider(os.environ["PHOTO_STORAGE_ROOT"], os.environ["PHOTO_LIBRARY_ROOT"])
    state = state or {}
    if state.get("finished"):
        print(json.dumps(state), flush=True)
        return
    totals = {name: state.get(name, 0) for name in ("checked", "confirmed", "saved", "unreadable")}
    initial_count = totals["checked"]
    with closing(psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=10,
                                 options="-c statement_timeout=30000 -c lock_timeout=2000")) as db:
        db.set_session(readonly=not args.apply)
        initial_short = state.get("short", True)
        for short in ((True, False) if initial_short else (False,)):
            cursor = tuple(state["cursor"]) if short == initial_short and state.get("cursor") else None
            while rows := next_batch(db, cursor, short=short):
                await wait_for_capacity()
                if args.limit is not None:
                    rows = rows[:args.limit - (totals["checked"] - initial_count)]
                confirmed, unreadable = identify(storage, rows)
                totals["checked"] += len(rows)
                totals["confirmed"] += len(confirmed)
                totals["unreadable"] += unreadable
                if args.apply:
                    totals["saved"] += save(db, confirmed)
                cursor = rows[-1][1], rows[-1][0]
                save_checkpoint(args.checkpoint, totals, short, cursor)
                print(json.dumps(totals), flush=True)
                if args.limit is not None and totals["checked"] - initial_count >= args.limit:
                    return
                await asyncio.sleep(0.15)
    totals["finished"] = True
    save_checkpoint(args.checkpoint, totals, False, None)
    print(json.dumps(totals), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Save positively identified motion in the catalog")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--checkpoint", type=Path, help="Resume an applied run from a saved position")
    arguments = parser.parse_args()
    if arguments.limit is not None and arguments.limit < 1:
        parser.error("--limit must be positive")
    if arguments.checkpoint is None:
        asyncio.run(run(arguments))
    else:
        if not arguments.apply:
            parser.error("--checkpoint requires --apply")
        os.umask(0o077)
        checkpoint = arguments.checkpoint
        with checkpoint.with_suffix(".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            saved = json.loads(checkpoint.read_text()) if checkpoint.exists() else {}
            asyncio.run(run(arguments, saved))
