#!/usr/bin/env python3
"""A restart-safe preview/date queue; never hashes or copies an original."""
from __future__ import annotations
import argparse
import asyncio
from contextlib import closing
import json
import os
from pathlib import Path
from subprocess import TimeoutExpired
import time
import uuid
import threading
from collections import deque
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
import psycopg2
from psycopg2.extras import RealDictCursor, execute_values
import capture_date
import image_transforms
import preview_delivery
import preview_recovery
import throttle
import video_preview
from storage import LocalStorageProvider
from discover_nas_library import save_status


def build_preview(source, photo_id, media_type, *, destination=None):
    destination = destination or preview_delivery.THUMBNAIL_ROOT / f'{photo_id}.jpg'
    temporary = destination.with_name(f'{photo_id}.{uuid.uuid4().hex}.tmp.jpg')
    destination.parent.mkdir(parents=True, exist_ok=True)
    try:
        if media_type.startswith('video/'):
            try:
                duration = video_preview.probe_duration(source)
                video_preview.render(video_preview.poster_command(source, temporary, duration), temporary)
            except (video_preview.VideoPreviewError, TimeoutExpired):
                if not preview_recovery.recover_video(source, temporary):
                    raise
        else:
            try:
                data = image_transforms.encode(source, preview_recovery.EDGE, 80, 'jpeg')
            except (ValueError, OSError):
                recovered_type = preview_recovery.recover_image(source, temporary)
                if recovered_type is None:
                    raise
                media_type = recovered_type
            else:
                temporary.write_bytes(data)
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)
    return destination, media_type


async def prepare_managed_uploads(days):
    """Fill missing previews for recent uploads stored outside the shared folders."""
    provider = LocalStorageProvider(os.environ['PHOTO_STORAGE_ROOT'])
    with closing(psycopg2.connect(os.environ['DATABASE_URL'], connect_timeout=10)) as connection:
        connection.set_session(readonly=True)
        with connection, connection.cursor() as cursor:
            cursor.execute('''SELECT photo.id::text, photo.media_type, nas.provider_key
                FROM photos photo JOIN photo_copies nas ON nas.photo_id=photo.id
                WHERE photo.created_at >= now() - make_interval(days => %s)
                  AND nas.provider='nas' AND nas.status='available'
                  AND nas.provider_key NOT LIKE 'library/%%'
                  AND photo.media_kind IN ('photo', 'video')
                ORDER BY photo.created_at DESC''', (days,))
            pending = cursor.fetchall()
    counts = dict(examined=len(pending), rendered=0, failed=0)
    for photo_id, media_type, key in pending:
        if preview_delivery.cached_thumbnail([photo_id]):
            continue
        source = provider.resolve_local_path(key)
        if source is None:
            counts['failed'] += 1
            continue
        try:
            pressure = throttle.read_pressure()
            if pressure and pressure.hurting:
                await asyncio.sleep(2)
            build_preview(source, photo_id, media_type)
        except (ValueError, OSError, video_preview.VideoPreviewError, TimeoutExpired):
            counts['failed'] += 1
        else:
            counts['rendered'] += 1
    print(json.dumps(counts), flush=True)


def commit_rendered(connection, ready, failed):
    """Reject stale results before installing the preview or updating its metadata."""
    paths = [path for _, _, path in ready]
    try:
        with connection.cursor() as cur:
            ids = [row['photo_id'] for row, *_ in ready + failed]
            # Discovery also updates photos before nas_source_files. Take locks in
            # that order so no source change can race the rename and ready receipt.
            cur.execute('SELECT id FROM photos WHERE id=ANY(%s::uuid[]) ORDER BY id FOR UPDATE', (ids,))
            cur.execute("""SELECT photo_id::text, mtime_ns, byte_size FROM nas_source_files
                WHERE photo_id=ANY(%s::uuid[]) AND preview_ready_at IS NULL AND preview_error IS NULL""", (ids,))
            current = {photo_id: (mtime, size) for photo_id, mtime, size in cur.fetchall()}

        def matches(row):
            return current.get(row['photo_id']) == (row['mtime_ns'], row['byte_size'])

        accepted, errors = [], []
        for row, metadata, path in ready:
            if matches(row):
                photo_id = row['photo_id']
                os.replace(path, preview_delivery.THUMBNAIL_ROOT / f'{photo_id}.jpg')
                accepted.append((photo_id, metadata))
        for row, error in failed:
            if matches(row):
                errors.append((row['photo_id'], error))
        return commit_results(connection, accepted, errors), len(accepted), len(errors)
    except Exception:
        connection.rollback()
        raise
    finally:
        for path in paths:
            path.unlink(missing_ok=True)


def commit_results(connection, ready, failed):
    """Keep each preview/metadata pair atomic, amortizing durable disk flushes."""
    started = time.monotonic()
    try:
        with connection.cursor() as cur:
            if ready:
                execute_values(cur, '''UPDATE photos p SET taken_at=COALESCE(v.taken_at::timestamptz,p.taken_at),
                    latitude=COALESCE(p.latitude,v.latitude::double precision),
                    longitude=COALESCE(p.longitude,v.longitude::double precision),
                    duration_seconds=CASE WHEN v.duration IS NOT NULL AND COALESCE(p.duration_seconds,0)<=0
                        THEN v.duration::double precision ELSE p.duration_seconds END,
                    live_photo_content_id=COALESCE(v.live_photo_content_id::uuid,p.live_photo_content_id),
                    updated_at=now()
                    FROM (VALUES %s) AS v(photo_id,taken_at,latitude,longitude,duration,live_photo_content_id)
                    WHERE p.id=v.photo_id::uuid AND (
                        p.taken_at IS DISTINCT FROM COALESCE(v.taken_at::timestamptz,p.taken_at)
                        OR p.latitude IS DISTINCT FROM COALESCE(p.latitude,v.latitude::double precision)
                        OR p.longitude IS DISTINCT FROM COALESCE(p.longitude,v.longitude::double precision)
                        OR (v.duration IS NOT NULL AND COALESCE(p.duration_seconds,0)<=0)
                        OR (v.live_photo_content_id IS NOT NULL
                            AND p.live_photo_content_id IS DISTINCT FROM v.live_photo_content_id::uuid))''',
                    [(photo_id, m.taken_at, m.latitude, m.longitude, m.duration_seconds, m.live_photo_content_id)
                     for photo_id, m in ready], page_size=128)
                cur.execute('''UPDATE nas_source_files SET preview_ready_at=now(),metadata_ready_at=now()
                    WHERE photo_id=ANY(%s::uuid[])''',([photo_id for photo_id,_ in ready],))
            if failed:
                execute_values(cur,'''UPDATE nas_source_files n SET preview_error=v.error
                    FROM (VALUES %s) AS v(photo_id,error) WHERE n.photo_id=v.photo_id::uuid''',
                    [(photo_id,error[:500]) for photo_id,error in failed],page_size=128)
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    return time.monotonic() - started


def render_item(provider, row):
    """Rendering is independent; only the coordinator writes to PostgreSQL."""
    decode_seconds = metadata_seconds = 0.0
    staged = preview_delivery.THUMBNAIL_ROOT / f".{row['photo_id']}.{uuid.uuid4().hex}.staged.jpg"
    try:
        source = provider.resolve_local_path(row['provider_key'])
        if source is None:
            raise FileNotFoundError('Source is unavailable')
        started = time.monotonic()
        _, media_type = build_preview(source, row['photo_id'], row['media_type'], destination=staged)
        decode_seconds = time.monotonic() - started
        started = time.monotonic()
        metadata = capture_date.extract(source, original_filename=row['original_filename'], media_type=media_type)
        metadata_seconds = time.monotonic() - started
        return row, metadata, staged, None, decode_seconds, metadata_seconds
    except Exception as error:
        staged.unlink(missing_ok=True)
        return row, None, None, str(error) or type(error).__name__, decode_seconds, metadata_seconds


def heartbeat(status, stop, report):
    samples = deque()
    while not stop.wait(3):
        if status.get('counts_authoritative'):
            now = time.monotonic()
            samples.append((now,status['completed']))
            while len(samples)>2 and samples[1][0]<now-60:
                samples.popleft()
            elapsed = now-samples[0][0]
            if elapsed>=15:
                status['rate_per_minute'] = round(max(0,status['completed']-samples[0][1])*60/elapsed,2)
        report()


def prepare_batch(connection, pool, provider, workers, commit_size, rows, status):
    pending = iter(rows)
    futures = set()
    ready, failed = [], []
    flush_at = None

    def commit_pending():
        nonlocal flush_at
        if not ready and not failed:
            return
        status['stage'] = 'saving'
        elapsed, completed, errors = commit_rendered(connection, ready, failed)
        status['commit_seconds'] += elapsed
        status['completed'] += completed
        status['failed'] += errors
        ready.clear()
        failed.clear()
        flush_at = None
        status['stage'] = 'rendering'

    try:
        while True:
            for _ in range(workers - len(futures)):
                row = next(pending, None)
                if row is None:
                    break
                futures.add(pool.submit(render_item, provider, row))
            status['in_flight'] = len(futures)
            if not futures:
                break
            timeout = max(0, flush_at - time.monotonic()) if flush_at is not None else None
            finished, futures = wait(futures, timeout=timeout, return_when=FIRST_COMPLETED)
            for future in finished:
                row, metadata, path, error, decode_seconds, metadata_seconds = future.result()
                status['decode_seconds'] += decode_seconds
                status['metadata_seconds'] += metadata_seconds
                if error:
                    failed.append((row, error))
                else:
                    ready.append((row, metadata, path))
                if flush_at is None:
                    flush_at = time.monotonic() + 0.5
            if flush_at is not None and (len(ready) + len(failed) >= commit_size or time.monotonic() >= flush_at):
                commit_pending()
        commit_pending()
    finally:
        for _, _, path in ready:
            path.unlink(missing_ok=True)
        for future in futures:
            if not future.cancel():
                _, _, path, *_ = future.result()
                if path is not None:
                    path.unlink(missing_ok=True)


def next_batch(connection, limit, newest):
    order = 'DESC' if newest else 'ASC'
    with connection.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(f"""SELECT n.photo_id::text, n.mtime_ns, n.byte_size, p.media_type,
                p.original_filename, nas.provider_key
            FROM nas_source_files n JOIN photos p ON p.id=n.photo_id
            JOIN photo_copies nas ON nas.photo_id=p.id AND nas.provider='nas' AND nas.status='available'
            WHERE n.preview_ready_at IS NULL AND n.preview_error IS NULL
            ORDER BY n.created_at {order}, n.photo_id {order} LIMIT %s""", (limit,))
        rows = cur.fetchall()
    connection.commit()
    return rows


def run(args):
    os.nice(10)
    provider = LocalStorageProvider(os.environ['PHOTO_STORAGE_ROOT'])
    state = Path(args.status)
    workers = max(1, min(8, getattr(args,'workers',None) or int(os.environ.get('KINDRED_PREVIEW_WORKERS','4'))))
    commit_size = max(16, min(128, int(os.environ.get("KINDRED_PREVIEW_COMMIT_SIZE","64"))))
    batch_size = workers * 2
    previous = {}
    try:
        previous = json.loads(state.read_text())
    except (OSError,ValueError):
        pass
    status = dict(running=True,phase='previews',completed=previous.get('completed',0),
                  failed=previous.get('failed',0),waiting=False,
                  decode_seconds=previous.get('decode_seconds',0.0),
                  metadata_seconds=previous.get('metadata_seconds',0.0),
                  commit_seconds=previous.get('commit_seconds',0.0),
                  workers=workers,commit_batch_size=commit_size,in_flight=0,stage='starting',
                  independent_queue=True)
    status_lock = threading.Lock()

    def report():
        with status_lock:
            save_status(state, dict(status))

    report()
    stop = threading.Event()
    reporter = threading.Thread(target=heartbeat,args=(status,stop,report),daemon=True)
    reporter.start()
    try:
        with closing(psycopg2.connect(os.environ['DATABASE_URL'])) as connection, ThreadPoolExecutor(max_workers=workers) as pool:
            with connection.cursor() as cur:
                cur.execute('SELECT pg_try_advisory_lock(4921733104)')
                if not cur.fetchone()[0]:
                    raise RuntimeError('A preview worker is already running')
            connection.commit()
            status['stage']='counting_existing_previews'
            with connection.cursor() as cur:
                cur.execute('''SELECT count(*) FILTER (WHERE preview_ready_at IS NOT NULL),
                    count(*) FILTER (WHERE preview_error IS NOT NULL) FROM nas_source_files''')
                completed, failed = cur.fetchone()
            connection.commit()
            status.update(completed=completed,failed=failed,counts_authoritative=True)
            turn = 0
            while True:
                # Alternate toward the back of the queue periodically so older
                # photos still advance during sustained arrivals.
                rows = next_batch(connection, batch_size, newest=turn % 4 != 3)
                if rows:
                    turn += 1
                    status.update(phase='previews', stage='rendering', waiting=False)
                    report()
                    prepare_batch(connection, pool, provider, workers, commit_size, rows, status)
                elif status['stage'] != 'queue_empty':
                    status.update(phase='previews', waiting=True, stage='queue_empty', in_flight=0)
                    report()
                if args.once:
                    break
                if not rows:
                    stop.wait(2)
        status['running']=False
    except Exception:
        status.update(running=False,stage='failed')
        raise
    finally:
        stop.set();reporter.join(timeout=5)
        report()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--status',default='/app/data/nas-preview-status.json')
    parser.add_argument('--once',action='store_true')
    parser.add_argument('--workers',type=int)
    parser.add_argument('--managed-days', type=int, choices=range(1, 91), metavar='DAYS')
    args = parser.parse_args()
    if args.managed_days:
        asyncio.run(prepare_managed_uploads(args.managed_days))
    else:
        run(args)
