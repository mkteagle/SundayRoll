#!/usr/bin/env python3
"""Privately mirror eligible NAS originals to the verified household Flickr account."""
from __future__ import annotations

import argparse
import asyncio
from collections import Counter
from contextlib import closing
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import shutil
import sqlite3
import tempfile
import time

import psycopg2

from discover_nas_library import save_status
from flickr_match_worker import STATUS_FILE as MATCH_STATUS, fingerprint_stat, record_match
from storage.local import LocalStorageProvider
import throttle
from worker_priority import IndexingPriority

STATUS_FILE = "worker-status/flickr-nas-backup-status.json"
ZERO_UUID = "00000000-0000-0000-0000-000000000000"
IMAGE_FORMATS = {".jpg", ".jpeg", ".png", ".gif", ".heic", ".heif", ".tiff", ".tif", ".bmp"}
VIDEO_FORMATS = {".mp4", ".mov", ".avi", ".wmv", ".mpeg", ".mpg", ".3gp", ".m2ts", ".ogg", ".ogv"}


def comparison_complete(path):
    try:
        state = json.loads(path.read_text())
    except (OSError, ValueError):
        return False
    return (bool(state.get("complete")) and state.get("scope", "account") == "account"
            and state.get("remote_total", 0) > 0 and state.get("completed") == state["remote_total"])


def pending(query, cursor, limit, new_since=None, registered_since=None, *,
            source_folders=(), exclude_recent_since=None):
    conditions = []
    parameters = [cursor]
    if source_folders:
        conditions.append("split_part(n.provider_key, '/', 1) = 'library' "
                          "AND split_part(n.provider_key, '/', 2) = ANY(%s)")
        parameters.append(list(source_folders))
    cutoff = new_since or exclude_recent_since
    if cutoff is not None:
        recent = """n.provider_key LIKE 'library/%%' AND p.created_at >= %s
            AND EXISTS (SELECT 1 FROM nas_source_files source WHERE source.photo_id = n.photo_id
                        AND (source.mtime_ns >= %s OR p.created_at >= %s))"""
        conditions.append(f"{'NOT ' if exclude_recent_since else ''}({recent})")
        parameters.extend((cutoff, int(cutoff.timestamp()) * 1_000_000_000, registered_since))
    scope = ''.join(f' AND ({condition})' for condition in conditions)
    return query(f"""
        SELECT n.photo_id::text, n.provider_key, n.byte_size, n.updated_at,
               p.media_kind, p.original_filename, p.title, p.description
        FROM photo_copies n JOIN photos p ON p.id=n.photo_id
        WHERE n.provider='nas' AND n.status='available' AND n.photo_id > %s
          AND n.provider_key IS NOT NULL AND n.byte_size > 0 AND p.legacy_photo_id IS NULL
          {scope}
          AND NOT EXISTS (
              SELECT 1 FROM photo_copies remote
              WHERE remote.photo_id=n.photo_id AND remote.provider='flickr'
                AND (remote.provider_key IS NOT NULL OR remote.status='deleted')
          )
          AND NOT EXISTS (
              SELECT 1 FROM replication_jobs job
              WHERE job.photo_id=n.photo_id AND job.target_provider='flickr'
                AND job.status IN ('pending','running','retry')
          )
        ORDER BY n.photo_id LIMIT %s
    """, (*parameters, limit))


def supported(row):
    suffix = Path(row["original_filename"] or row["provider_key"]).suffix.lower()
    if row["media_kind"] == "video":
        return suffix in VIDEO_FORMATS and row["byte_size"] <= 1_000_000_000
    return suffix in IMAGE_FORMATS and row["byte_size"] <= 200_000_000


async def copy_to_flickr(main, storage, creds, row, attempts):
    source = storage.resolve_local_path(row["provider_key"])
    if source is None or source.stat().st_size != row["byte_size"]:
        return "retry"
    before = fingerprint_stat(source.stat())
    name = row["original_filename"] or source.name
    if row["media_kind"] == "video":
        from video_mirror import validate_part

        try:
            await asyncio.to_thread(validate_part, source)
        except (ValueError, RuntimeError):
            return "video_needs_review"
    tag = "kindred:backup=" + row["photo_id"].replace("-", "")
    photo_id = None
    if attempts > 1:
        result = await main.flickr_api({
            "method": "flickr.photos.search", "user_id": creds["user_id"],
            "machine_tags": tag, "per_page": 2,
        }, creds)
        found = result.get("photos", {}).get("photo", [])
        if len(found) > 1 or any(item.get("owner") != creds["user_id"] for item in found):
            return "link_needs_review"
        if found:
            photo_id = str(found[0]["id"])
    if not photo_id:
        with tempfile.TemporaryDirectory(prefix="kindred-nas-flickr-") as directory:
            upload_source = source
            if Path(name).suffix.lower() in {".heic", ".heif"}:
                upload_source = Path(directory) / "original"
                await asyncio.to_thread(shutil.copyfile, source, upload_source)
            photo_id = await asyncio.wait_for(main._upload_to_flickr(
                str(upload_source), name, row["title"] or "", row["description"] or "",
                creds, privacy="private", tags=tag, deduplicate=True,
            ), timeout=600)
    if row["media_kind"] == "video":
        info = (await main.flickr_api({"method": "flickr.photos.getInfo", "photo_id": photo_id}, creds)).get("photo", {})
        video = info.get("video", {})
        if str(video.get("failed")) == "1":
            return "video_needs_review"
        if str(video.get("ready")) != "1" or str(video.get("pending")) != "0":
            return "retry"
    if before != fingerprint_stat(source.stat()):
        return "retry"
    try:
        saved = record_match(main.db_query, creds["user_id"], photo_id,
                             row, None, row["byte_size"])
    except psycopg2.errors.UniqueViolation:
        return "duplicate_already_in_flickr"
    return "linked" if saved else "link_needs_review"


async def back_up(main, args, checkpoint, cursor, counters, report, wait_for_indexing):
    connected = main.get_flickr_credentials()
    if not connected or not connected.get("verified"):
        raise RuntimeError("The household Flickr destination must be verified")
    owner = connected["user_id"]
    main._flickr_pacer.share = 0.10
    if (await main.flickr_api({"method": "flickr.test.login"}, connected))["user"]["id"] != owner:
        raise RuntimeError("The verified Flickr owner changed")
    storage = LocalStorageProvider(os.environ["PHOTO_STORAGE_ROOT"], os.environ["PHOTO_LIBRARY_ROOT"])
    rows = pending(main.db_query, cursor, args.batch_size, args.new_since, args.registered_since,
                   source_folders=args.source_folder, exclude_recent_since=args.exclude_recent_since)
    for row in rows:
        photo_id, stamp = row["photo_id"], row["updated_at"].isoformat()
        previous = checkpoint.execute("""
            SELECT outcome, attempts, retry_after FROM checked
            WHERE owner=? AND photo_id=? AND source_stamp=?
        """, (owner, photo_id, stamp)).fetchone()
        cursor = photo_id
        if previous and (previous[0] != "retry" or previous[2] > time.time()):
            continue
        attempts = (previous[1] if previous else 0) + 1
        retry_after = int(time.time()) + min(86400, 300 * 2**min(attempts - 1, 9))
        receipt = (owner, photo_id, stamp)
        if not supported(row):
            outcome = "unsupported"
        elif not args.apply:
            outcome = "eligible"
        else:
            await throttle.wait_for_capacity()
            await wait_for_indexing()
            with checkpoint:
                checkpoint.execute("INSERT OR REPLACE INTO checked VALUES (?,?,?,?,?,?)",
                                   (*receipt, "retry", attempts, retry_after))
            try:
                outcome = await copy_to_flickr(main, storage, connected, row, attempts)
            except Exception as error:
                print(f"Flickr backup will retry after {type(error).__name__}", flush=True)
                outcome = "retry"
            await asyncio.sleep(args.item_delay)
        counters[outcome] += 1
        if args.apply:
            with checkpoint:
                checkpoint.execute("INSERT OR REPLACE INTO checked VALUES (?,?,?,?,?,?)",
                                   (*receipt, outcome, attempts, retry_after))
            report("backing_up")
    return cursor if rows else None


async def run(args):
    import main

    # Recent copies use existing originals and do not need generated previews.
    priority = IndexingPriority(args.status.parent.parent) if not (args.new_since or args.before_matching) else None
    args.checkpoint.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with args.checkpoint.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with closing(sqlite3.connect(args.checkpoint)) as checkpoint:
            checkpoint.execute("""
                CREATE TABLE IF NOT EXISTS checked (
                    owner TEXT, photo_id TEXT, source_stamp TEXT, outcome TEXT,
                    attempts INTEGER, retry_after INTEGER, PRIMARY KEY (owner, photo_id)
                )
            """)
            os.chmod(args.checkpoint, 0o600)
            counts = Counter()
            cursor = ZERO_UUID

            def report(phase, waiting=False):
                save_status(args.status, dict(
                    running=phase == "backing_up", complete=phase == "caught_up",
                    phase=phase, waiting=waiting, completed=sum(counts.values()), matched=counts["linked"],
                    skipped=sum(counts[name] for name in ("unsupported","video_needs_review","link_needs_review")),
                    failed=counts["retry"],
                ))

            async def wait_for_indexing():
                if priority and await priority.wait_async(lambda phase: report(phase, waiting=True)):
                    report("backing_up")

            while True:
                historical_ready = comparison_complete(args.comparison)
                if (args.new_since or args.before_matching) and historical_ready:
                    report('caught_up')
                    return
                ready = not args.apply or historical_ready or args.new_since is not None or args.before_matching
                phase = "backing_up" if ready else "waiting_for_flickr_match"
                if ready:
                    await wait_for_indexing()
                    report(phase)
                    cursor = await back_up(main, args, checkpoint, cursor, counts, report, wait_for_indexing)
                    if cursor is None:
                        phase = "caught_up"
                report(phase)
                if not args.watch and (not ready or not (args.new_since or args.source_folder) or cursor is None):
                    print(dict(counts), flush=True)
                    return
                if cursor is None:
                    cursor = ZERO_UUID
                    await asyncio.sleep(300)
                elif not ready:
                    await asyncio.sleep(60)


def parse_cutoff(value):
    cutoff = datetime.fromisoformat(value)
    if cutoff.tzinfo is None:
        raise argparse.ArgumentTypeError("Include a time zone in the cutoff")
    return cutoff.astimezone(timezone.utc)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--watch", action="store_true")
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--item-delay", type=float, default=1)
    parser.add_argument("--checkpoint", type=Path, default=Path("/app/flickr-backup/backup.sqlite"))
    parser.add_argument("--status", type=Path, default=Path("/app/data") / STATUS_FILE)
    parser.add_argument("--comparison", type=Path, default=Path("/app/data") / MATCH_STATUS)
    cutoff = parser.add_mutually_exclusive_group()
    cutoff.add_argument("--new-since", type=parse_cutoff,
                        help="Back up newly registered NAS files after this ISO 8601 cutoff during original matching")
    cutoff.add_argument("--exclude-recent-since", type=parse_cutoff,
                        help="Leave originals selected by the complementary recent worker to that worker")
    parser.add_argument("--registered-since", type=parse_cutoff,
                        help="Include NAS originals first registered after this catalog baseline, regardless of file mtime")
    parser.add_argument("--source-folder", action="append", default=[],
                        help="Restrict the backup to this exact top-level NAS library folder. Repeat for more folders.")
    parser.add_argument("--before-matching", action="store_true",
                        help="Run the selected folders while the full Flickr comparison is in progress")
    options = parser.parse_args()
    recent_cutoff = options.new_since or options.exclude_recent_since
    if options.registered_since and (not recent_cutoff or options.registered_since < recent_cutoff):
        parser.error("--registered-since requires a recent cutoff and cannot precede it")
    if any(folder in ("", ".", "..") or "/" in folder for folder in options.source_folder):
        parser.error("--source-folder must name a top-level NAS library folder")
    if (options.before_matching or options.exclude_recent_since) and not options.source_folder:
        parser.error("--before-matching and --exclude-recent-since require --source-folder")
    if not 1 <= options.batch_size <= 128 or options.item_delay < 0:
        parser.error("Invalid batch size or item delay")
    asyncio.run(run(options))
