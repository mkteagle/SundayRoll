#!/usr/bin/env python3
"""Privately mirror eligible NAS originals to the verified household Flickr account."""
from __future__ import annotations

import argparse
import asyncio
from collections import Counter
from contextlib import closing
from datetime import datetime, timezone
import fcntl
import os
from pathlib import Path
import shutil
import sqlite3
import tempfile
import time

import httpx
import psycopg2

from discover_nas_library import save_status
from flickr_match_worker import fingerprint_stat, record_match
from flickr_backup_policy import IMAGE_FORMATS, IMAGE_MAX_BYTES, VIDEO_FORMATS, VIDEO_MAX_BYTES
from flickr_upload_response import FlickrUploadUnavailable
from storage.local import LocalStorageProvider
import throttle

STATUS_FILE = "worker-status/flickr-nas-backup-status.json"
ZERO_UUID = "00000000-0000-0000-0000-000000000000"
DEFAULT_CONCURRENCY = 4
MAX_CONCURRENCY = 8


class UploadGate:
    def __init__(self, concurrency):
        self.slots = asyncio.Semaphore(concurrency)
        self.admission = asyncio.Lock()
        self.resume_at = 0.0
        self.in_flight = 0
        self.peak_in_flight = 0
        self.waiting_for_nas = False

    async def wait(self, report):
        # Serialize admission so a pressure pause or Flickr cooldown blocks
        # every new transfer while in-flight uploads finish normally.
        while True:
            cooldown = self.resume_at - time.monotonic()
            if cooldown > 0:
                report("retrying", waiting=True)
                await asyncio.sleep(cooldown)
            pressure = throttle.read_pressure()
            self.waiting_for_nas = pressure is not None and pressure.hurting
            try:
                await throttle.wait_for_capacity()
            finally:
                self.waiting_for_nas = False
            if time.monotonic() >= self.resume_at:
                return


def pending(query, cursor, limit, new_since=None, registered_since=None, *,
            source_folders=(), exclude_recent_since=None, photo_ids=None):
    conditions = []
    if photo_ids is None:
        selection, parameters = "n.photo_id > %s", [cursor]
    else:
        selection, parameters = "n.photo_id = ANY(%s::uuid[])", [list(photo_ids)]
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
        WHERE n.provider='nas' AND n.status='available' AND {selection}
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
        return suffix in VIDEO_FORMATS and row["byte_size"] <= VIDEO_MAX_BYTES
    return suffix in IMAGE_FORMATS and row["byte_size"] <= IMAGE_MAX_BYTES


async def copy_to_flickr(main, storage, creds, row, attempts, *, upload_client):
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
                creds, privacy="private", tags=tag, deduplicate=True, upload_client=upload_client,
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
        saved = await asyncio.to_thread(record_match, main.db_query, creds["user_id"], photo_id,
                                        row, None, row["byte_size"])
    except psycopg2.errors.UniqueViolation:
        return "duplicate_already_in_flickr"
    return "linked" if saved else "link_needs_review"


class FlickrUnavailable(Exception):
    pass


def finish_job(query, job, retry_after):
    if retry_after:
        query("""UPDATE nas_photo_flickr_jobs SET due_at=to_timestamp(%s)
            WHERE photo_id=%s AND version=%s""", (retry_after, job["photo_id"], job["version"]), fetch=False)
    else:
        query("DELETE FROM nas_photo_flickr_jobs WHERE photo_id=%s AND version=%s",
              (job["photo_id"], job["version"]), fetch=False)


async def back_up(main, args, checkpoint, cursor, counters, report, *, gate, upload_client,
                  priority=False, session=None):
    connected = main.get_flickr_credentials()
    if not connected or not connected.get("verified"):
        raise RuntimeError("The household Flickr destination must be verified")
    owner = connected["user_id"]
    main._flickr_pacer.share = 0.10
    if session is None or session.get("owner") != owner or session.get("expires", 0) <= time.monotonic():
        try:
            login = await main.flickr_api({"method": "flickr.test.login"}, connected)
        except Exception as error:
            raise FlickrUnavailable(type(error).__name__) from error
        if login["user"]["id"] != owner:
            raise RuntimeError("The verified Flickr owner changed")
        if session is not None:
            session.update(owner=owner, expires=time.monotonic() + 300)
    storage = LocalStorageProvider(os.environ["PHOTO_STORAGE_ROOT"], os.environ["PHOTO_LIBRARY_ROOT"])
    jobs, retries = {}, {}
    limit = min(max(4, args.concurrency * 4), args.batch_size) if session is not None else args.batch_size
    unscoped = not (args.source_folder or args.new_since or args.exclude_recent_since)
    if priority:
        if unscoped:
            for job in main.db_query("""SELECT photo_id::text, version::text FROM nas_photo_flickr_jobs
                WHERE due_at <= now() ORDER BY due_at, photo_id LIMIT %s""", (limit,)):
                jobs[job["photo_id"]] = job
            retries = dict(checkpoint.execute("""SELECT photo_id, source_stamp FROM checked
                WHERE owner=? AND outcome='retry' AND retry_after <= ? ORDER BY retry_after LIMIT ?""",
                (owner, int(time.time()), limit)))
        if not jobs and not retries:
            return None
    rows = pending(main.db_query, cursor, limit * 2 if priority else limit, args.new_since, args.registered_since,
                   source_folders=args.source_folder, exclude_recent_since=args.exclude_recent_since,
                   photo_ids=jobs.keys() | retries.keys() if priority else None)
    if priority:
        eligible = {row["photo_id"] for row in rows}
        for photo_id in (jobs.keys() | retries.keys()) - eligible:
            if photo_id in jobs:
                finish_job(main.db_query, jobs[photo_id], None)
            if photo_id in retries:
                with checkpoint:
                    checkpoint.execute("""UPDATE checked SET outcome='resolved'
                        WHERE owner=? AND photo_id=? AND source_stamp=? AND outcome='retry'""",
                        (owner, photo_id, retries[photo_id]))
        by_id = {row["photo_id"]: row for row in rows}
        rows = [by_id[key] for key in dict.fromkeys([*jobs, *retries]) if key in by_id]

    async def process(row):
        async with gate.slots:
            photo_id, stamp = row["photo_id"], row["updated_at"].isoformat()
            previous = checkpoint.execute("""
                SELECT outcome, attempts, retry_after FROM checked
                WHERE owner=? AND photo_id=? AND source_stamp=?
            """, (owner, photo_id, stamp)).fetchone()
            if previous and (previous[0] != "retry" or previous[2] > time.time()):
                if photo_id in jobs:
                    finish_job(main.db_query, jobs[photo_id], previous[2] if previous[0] == "retry" else None)
                return
            attempts = (previous[1] if previous else 0) + 1
            retry_delay = min(86400, 300 * 2**min(attempts - 1, 9))
            receipt = (owner, photo_id, stamp)
            if not supported(row):
                outcome = "unsupported"
            elif not args.apply:
                outcome = "eligible"
            else:
                async with gate.admission:
                    await gate.wait(report)
                    # Keep the intent durable so a crash always rechecks the
                    # Flickr backup tag before sending the file again.
                    with checkpoint:
                        checkpoint.execute("INSERT OR REPLACE INTO checked VALUES (?,?,?,?,?,?)",
                                           (*receipt, "retry", attempts, int(time.time()) + retry_delay))
                    gate.in_flight += 1
                    gate.peak_in_flight = max(gate.peak_in_flight, gate.in_flight)
                try:
                    report("backing_up")
                    outcome = await copy_to_flickr(main, storage, connected, row, attempts,
                                                   upload_client=upload_client)
                except FlickrUploadUnavailable as error:
                    retry_delay = max(retry_delay, error.retry_after)
                    gate.resume_at = max(gate.resume_at, time.monotonic() + error.retry_after)
                    outcome = "retry"
                    print(f"Flickr upload cooldown: {error.retry_after}s", flush=True)
                except Exception as error:
                    print(f"Flickr backup will retry after {type(error).__name__}", flush=True)
                    outcome = "retry"
                finally:
                    gate.in_flight -= 1
            counters[outcome] += 1
            if args.apply:
                retry_after = int(time.time()) + retry_delay
                with checkpoint:
                    checkpoint.execute("INSERT OR REPLACE INTO checked VALUES (?,?,?,?,?,?)",
                                       (*receipt, outcome, attempts, retry_after))
                if photo_id in jobs:
                    finish_job(main.db_query, jobs[photo_id], retry_after if outcome == "retry" else None)
                report("backing_up")
                if outcome != "unsupported":
                    await asyncio.sleep(args.item_delay)

    # Finish the entire selected batch before advancing the archive cursor,
    # even when the last item in the batch uploads before an earlier one.
    async with asyncio.TaskGroup() as tasks:
        for row in rows:
            tasks.create_task(process(row))
    return rows[-1]["photo_id"] if rows else None


async def run(args):
    import main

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
            checkpoint.execute("""CREATE INDEX IF NOT EXISTS checked_due
                ON checked (owner, retry_after) WHERE outcome='retry'""")
            checkpoint.execute("CREATE TABLE IF NOT EXISTS archive_cursor (id INTEGER PRIMARY KEY, photo_id TEXT)")
            os.chmod(args.checkpoint, 0o600)
            counts = Counter()
            gate = UploadGate(args.concurrency)
            saved = checkpoint.execute('SELECT photo_id FROM archive_cursor WHERE id=1').fetchone() if args.watch else None
            cursor = saved[0] if saved else ZERO_UUID
            session = {} if args.watch else None
            resume_archive = 0
            phase = "starting"
            phase_waiting = False
            instance = os.environ.get("HOSTNAME")

            def write_status():
                current_phase, is_waiting = phase, phase_waiting
                if gate.waiting_for_nas:
                    current_phase, is_waiting = "waiting_for_nas", True
                elif phase == "backing_up" and time.monotonic() < gate.resume_at:
                    current_phase, is_waiting = "retrying", True
                save_status(args.status, dict(
                    running=current_phase == "backing_up", complete=current_phase == "caught_up",
                    phase=current_phase, waiting=is_waiting, completed=sum(counts.values()), matched=counts["linked"],
                    skipped=sum(counts[name] for name in ("unsupported","video_needs_review","link_needs_review")),
                    failed=counts["retry"], workers=args.concurrency,
                    in_flight=gate.in_flight, peak_in_flight=gate.peak_in_flight, instance=instance,
                ))

            def report(current_phase, waiting=False):
                nonlocal phase, phase_waiting
                phase = current_phase
                phase_waiting = waiting
                write_status()

            async def heartbeat():
                next_log = time.monotonic() + 60
                while True:
                    await asyncio.sleep(15)
                    write_status()
                    now = time.monotonic()
                    if now >= next_log:
                        print(f"Flickr progress: {counts['linked']} linked, {counts['retry']} retries, "
                              f"{gate.in_flight}/{args.concurrency} jobs in flight", flush=True)
                        next_log = now + 60

            async def watch_uploads(upload_client):
                nonlocal cursor, resume_archive
                while True:
                    report("backing_up")
                    try:
                        if args.watch and args.apply:
                            queued = await back_up(main, args, checkpoint, ZERO_UUID, counts, report,
                                                   priority=True, session=session, gate=gate, upload_client=upload_client)
                        else:
                            queued = None
                        if time.monotonic() >= resume_archive:
                            cursor = await back_up(main, args, checkpoint, cursor, counts, report, session=session,
                                                       gate=gate, upload_client=upload_client)
                            if args.watch:
                                with checkpoint:
                                    checkpoint.execute('INSERT OR REPLACE INTO archive_cursor VALUES (1,?)',
                                                       (cursor or ZERO_UUID,))
                            if cursor is None:
                                if not args.watch:
                                    report("caught_up")
                                    print(dict(counts), flush=True)
                                    return
                                cursor = ZERO_UUID
                                resume_archive = time.monotonic() + 300
                        elif not queued:
                            report("caught_up")
                            await asyncio.sleep(5)
                    except FlickrUnavailable as error:
                        if not args.watch:
                            raise
                        print(f"Flickr connection will retry after {error}", flush=True)
                        report("retrying", waiting=True)
                        await asyncio.sleep(30)

            limits = httpx.Limits(max_connections=args.concurrency, max_keepalive_connections=args.concurrency)
            async with httpx.AsyncClient(timeout=3600, limits=limits) as upload_client:
                if not args.watch:
                    await watch_uploads(upload_client)
                    return
                async with asyncio.TaskGroup() as tasks:
                    status_task = tasks.create_task(heartbeat())
                    try:
                        await watch_uploads(upload_client)
                    finally:
                        status_task.cancel()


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
    parser.add_argument("--concurrency", type=int,
                        default=os.environ.get("SUNDAYROLL_FLICKR_CONCURRENCY", DEFAULT_CONCURRENCY),
                        help="Maximum simultaneous Flickr uploads (default: 4)")
    parser.add_argument("--checkpoint", type=Path, default=Path("/app/flickr-backup/backup.sqlite"))
    parser.add_argument("--status", type=Path, default=Path("/app/data") / STATUS_FILE)
    # Accept the retired options so existing worker invocations can be upgraded in place.
    parser.add_argument("--comparison", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--before-matching", action="store_true", help=argparse.SUPPRESS)
    cutoff = parser.add_mutually_exclusive_group()
    cutoff.add_argument("--new-since", type=parse_cutoff,
                        help="Back up newly registered NAS files after this ISO 8601 cutoff")
    cutoff.add_argument("--exclude-recent-since", type=parse_cutoff,
                        help="Leave originals selected by the complementary recent worker to that worker")
    parser.add_argument("--registered-since", type=parse_cutoff,
                        help="Include NAS originals first registered after this catalog baseline, regardless of file mtime")
    parser.add_argument("--source-folder", action="append", default=[],
                        help="Restrict the backup to this exact top-level NAS library folder. Repeat for more folders.")
    options = parser.parse_args()
    recent_cutoff = options.new_since or options.exclude_recent_since
    if options.registered_since and (not recent_cutoff or options.registered_since < recent_cutoff):
        parser.error("--registered-since requires a recent cutoff and cannot precede it")
    if any(folder in ("", ".", "..") or "/" in folder for folder in options.source_folder):
        parser.error("--source-folder must name a top-level NAS library folder")
    if options.exclude_recent_since and not options.source_folder:
        parser.error("--exclude-recent-since requires --source-folder")
    if not 1 <= options.batch_size <= 128 or options.item_delay < 0:
        parser.error("Invalid batch size or item delay")
    if not 1 <= options.concurrency <= MAX_CONCURRENCY:
        parser.error(f"Concurrency must be between 1 and {MAX_CONCURRENCY}")
    asyncio.run(run(options))
