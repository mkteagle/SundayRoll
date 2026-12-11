"""Exercise discovery, previews and R2 against an isolated migrated PostgreSQL database."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import os
import sqlite3
from threading import Event
from types import SimpleNamespace
import uuid

from PIL import Image
import psycopg2
import pytest

import discover_nas_library as discovery
import prepare_nas_previews as previews
from capture_date import Capture
from preview_delivery import THUMBNAIL_ROOT
from publish_r2_thumbnails import publish_ready
from r2_catalog import initialize_feed, sync_batch
from r2_thumbnails import key_for
from storage import LocalStorageProvider


def test_fast_preview_is_committed_while_another_photo_is_still_rendering(monkeypatch, tmp_path):
    slow_started, release, committed = Event(), Event(), Event()

    def render(provider, row):
        if row["photo_id"] == "slow":
            slow_started.set()
            assert release.wait(5)
        else:
            assert slow_started.wait(5)
        return row, Capture(), tmp_path / row["photo_id"], None, 0.01, 0.01

    def commit(connection, ready, failed):
        if any(row["photo_id"] == "fast" for row, *_ in ready):
            assert not release.is_set()
            committed.set()
        return 0.01, len(ready), len(failed)

    monkeypatch.setattr(previews, "render_item", render)
    monkeypatch.setattr(previews, "commit_rendered", commit)
    status = dict(completed=0, failed=0, commit_seconds=0, decode_seconds=0, metadata_seconds=0)
    with ThreadPoolExecutor(2) as pool, ThreadPoolExecutor(1) as coordinator:
        task = coordinator.submit(previews.prepare_batch, None, pool, None, 2, 64,
                                  [{"photo_id": "slow"}, {"photo_id": "fast"}], status)
        try:
            assert committed.wait(4)
        finally:
            release.set()
        task.result(timeout=5)
    assert status["completed"] == 2


def test_photo_reaches_catalog_and_r2_while_scan_and_flickr_are_pending(monkeypatch, tmp_path):
    database = os.environ.get("SUNDAYROLL_INDEXER_TEST_DATABASE_URL")
    if not database:
        pytest.skip("Set SUNDAYROLL_INDEXER_TEST_DATABASE_URL to a migrated disposable database")
    root = tmp_path / "library"
    root.mkdir()
    thumbnails = tmp_path / THUMBNAIL_ROOT.name
    thumbnails.mkdir()
    monkeypatch.setenv("DATABASE_URL", database)
    monkeypatch.setattr(previews.preview_delivery, "THUMBNAIL_ROOT", thumbnails)
    Image.new("RGB", (30, 30), color="red").save(root / "IMG_20050416.jpg")
    source_key = f"indexer-test-{uuid.uuid4()}"
    photo_id = str(discovery.source_file(root, root / "IMG_20050416.jpg", source_key).photo_id)
    scan_paused, release = Event(), Event()

    def walk(*args, **kwargs):
        yield str(root), [], ["IMG_20050416.jpg"]
        scan_paused.set()
        assert release.wait(10)

    monkeypatch.setattr(discovery.os, "walk", walk)
    state = tmp_path / "nas-discovery-status.json"
    args = argparse.Namespace(source=str(root), source_key=source_key, status=str(state),
                              limit=None, batch_size=1, rescan=False)
    uploads = []

    class R2:
        def put_object(self, **request):
            uploads.append(request["Key"])

    with closing(psycopg2.connect(database)) as conn, ThreadPoolExecutor(1) as discoverer:
        running = discoverer.submit(discovery.run, args)
        try:
            assert scan_paused.wait(5)
            assert discovery.read_status(state)["complete"] is False
            row, = [row for row in previews.next_batch(conn, 50, newest=True) if row["photo_id"] == photo_id]
            # Advance the Flickr retry clock without transferring an original.
            with conn, conn.cursor() as cursor:
                cursor.execute("UPDATE nas_photo_flickr_jobs SET due_at=now()+interval '1 hour' WHERE photo_id=%s", (photo_id,))
                assert cursor.rowcount == 1
            provider = LocalStorageProvider(str(tmp_path), str(root))
            row, metadata, path, error, *_ = previews.render_item(provider, row)
            assert not error
            assert previews.commit_rendered(conn, [(row, metadata, path)], [])[1:] == (1, 0)
            with closing(sqlite3.connect(":memory:")) as db, ThreadPoolExecutor(2) as pool:
                db.execute("CREATE TABLE published (key TEXT PRIMARY KEY, version TEXT NOT NULL)")
                initialize_feed(db)
                status = dict(completed=0, failed=0)
                assert publish_ready(SimpleNamespace(workers=2, root=thumbnails), R2(), source_key, db, pool, conn, status)
                assert sync_batch(db, conn, source_key, 0) > 0
                assert uploads == [key_for(photo_id)]
            with conn, conn.cursor() as cursor:
                cursor.execute("""SELECT n.preview_ready_at, n.metadata_ready_at, p.taken_at,
                       (SELECT count(*) FROM nas_photo_flickr_jobs WHERE photo_id=p.id AND due_at > now()),
                       (SELECT count(*) FROM nas_photo_r2_jobs WHERE photo_id=p.id),
                       (SELECT count(*) FROM r2_thumbnail_objects WHERE bucket=%s)
                    FROM nas_source_files n JOIN photos p ON p.id=n.photo_id WHERE p.id=%s""",
                    (source_key, photo_id))
                ready, metadata_ready, taken_at, flickr_waiting, r2_pending, r2_available = cursor.fetchone()
                assert ready and metadata_ready and taken_at
                assert (flickr_waiting, r2_pending, r2_available) == (1, 0, 1)
            assert discovery.read_status(state)["complete"] is False
        finally:
            release.set()
            try:
                running.result(timeout=5)
            finally:
                with conn, conn.cursor() as cursor:
                    cursor.execute("DELETE FROM r2_thumbnail_objects WHERE bucket=%s", (source_key,))
                    cursor.execute("DELETE FROM photos WHERE id=%s", (photo_id,))
