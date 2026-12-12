import argparse
import asyncio
from collections import Counter
from contextlib import closing
import sqlite3
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

from flickr_nas_backup import UploadGate, ZERO_UUID, back_up, pending, run, supported
from flickr_upload_response import FlickrUploadUnavailable, duplicate_photo_id, upload_retry_delay


class FlickrBackupTests(unittest.TestCase):
    def test_source_format_and_byte_size_respect_flickr_limits(self):
        args = dict(original_filename='image.heic', provider_key='library/source', media_kind='photo', byte_size=10)
        self.assertTrue(supported(args))
        self.assertFalse(supported(dict(args, original_filename='image.dng')))
        self.assertFalse(supported(dict(args, byte_size=200_000_001)))
        self.assertTrue(supported(dict(args, original_filename='video.mov', media_kind='video', byte_size=1_000_000_000)))

    def test_duplicate_receipt_only_reuses_a_valid_provider_id(self):
        self.assertEqual(duplicate_photo_id('<rsp stat="fail"><err code="9" duplicate_photo_id="123"/></rsp>'), '123')
        self.assertEqual(duplicate_photo_id('<rsp><err code="9"/><duplicate_photo_id>123</duplicate_photo_id></rsp>'), '123')
        self.assertIsNone(duplicate_photo_id('<rsp><err code="8" duplicate_photo_id="123"/></rsp>'))
        self.assertIsNone(duplicate_photo_id('<rsp><err code="9" duplicate_photo_id="https://example.net"/></rsp>'))
        self.assertIsNone(duplicate_photo_id('temporarily unavailable'))


class FlickrBackupRunTests(unittest.IsolatedAsyncioTestCase):
    async def test_full_backup_drains_batches_without_a_comparison_or_preview_status(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            args = argparse.Namespace(
                apply=True, watch=False, new_since=None, registered_since=None, concurrency=4,
                source_folder=[],
                checkpoint=directory / 'backup.sqlite', status=directory / 'recent.json',
            )
            with (patch.dict(sys.modules, main=SimpleNamespace()),
                  patch('flickr_nas_backup.back_up', new_callable=AsyncMock) as batch):
                batch.side_effect = ['first-batch-end', 'second-batch-end', None]
                await run(args)

            self.assertEqual([call.args[3] for call in batch.await_args_list],
                             [ZERO_UUID, 'first-batch-end', 'second-batch-end'])
            self.assertEqual(json.loads(args.status.read_text())['phase'], 'caught_up')

    def test_registered_after_baseline_qualifies_with_preserved_mtime(self):
        recent = datetime(2026, 11, 19, tzinfo=timezone.utc)
        baseline = datetime(2026, 12, 8, tzinfo=timezone.utc)

        def check_query(sql, params):
            self.assertIn('source.mtime_ns >= %s OR p.created_at >= %s', sql)
            self.assertEqual(params, (ZERO_UUID, recent, int(recent.timestamp()) * 1_000_000_000, baseline, 32))
            return []

        self.assertEqual(pending(check_query, ZERO_UUID, 32, recent, baseline), [])

    def test_folder_scope_can_exclude_the_exact_recent_selection(self):
        cutoff = datetime(2026, 11, 19, tzinfo=timezone.utc)
        baseline = datetime(2026, 12, 8, tzinfo=timezone.utc)

        def check_query(sql, params):
            self.assertIn("split_part(n.provider_key, '/', 2) = ANY(%s)", sql)
            self.assertIn("NOT (n.provider_key LIKE 'library/%%'", sql)
            self.assertIn('source.mtime_ns >= %s OR p.created_at >= %s', sql)
            self.assertEqual(params, (ZERO_UUID, ['Camera'], cutoff, int(cutoff.timestamp()) * 1_000_000_000,
                                      baseline, 32))
            return []

        self.assertEqual(pending(check_query, ZERO_UUID, 32, registered_since=baseline,
                                 source_folders=['Camera'], exclude_recent_since=cutoff), [])


class FlickrBackupParallelTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.checkpoint = self.enterContext(closing(sqlite3.connect(":memory:")))
        self.checkpoint.execute("""CREATE TABLE checked (
            owner TEXT, photo_id TEXT, source_stamp TEXT, outcome TEXT, attempts INTEGER,
            retry_after INTEGER, PRIMARY KEY(owner, photo_id)
        )""")
        self.args = argparse.Namespace(apply=True, source_folder=[], new_since=None, registered_since=None,
                                       exclude_recent_since=None, concurrency=3, batch_size=8, item_delay=0)
        self.main = SimpleNamespace(
            get_flickr_credentials=lambda: {"user_id": "owner", "verified": True},
            flickr_api=AsyncMock(return_value={"user": {"id": "owner"}}), _flickr_pacer=SimpleNamespace(), db_query=Mock(),
        )
        row = dict(provider_key="library/photo.jpg", original_filename="photo.jpg", media_kind="photo",
                   updated_at=datetime(2026, 12, 10, tzinfo=timezone.utc), byte_size=10)
        self.rows = [dict(row, photo_id=str(i)) for i in range(5)]
        self.gate = UploadGate(self.args.concurrency)
        self.counter = Counter()
        self.report = Mock()
        self.enterContext(patch.dict("os.environ", PHOTO_STORAGE_ROOT="/nas", PHOTO_LIBRARY_ROOT="/library"))
        self.enterContext(patch("flickr_nas_backup.LocalStorageProvider"))
        self.enterContext(patch("flickr_nas_backup.throttle.wait_for_capacity", new_callable=AsyncMock))

    async def batch(self):
        return await back_up(self.main, self.args, self.checkpoint, ZERO_UUID, self.counter, self.report,
                             gate=self.gate, upload_client=Mock())

    async def test_parallel_uploads_commit_independently_and_wait_before_advancing_cursor(self):
        first_started = asyncio.Event()
        finish_first = asyncio.Event()
        others_finished = asyncio.Event()
        started = []
        finished = []

        async def upload(_main, _storage, _creds, row, _attempts, *, upload_client):
            photo_id = row["photo_id"]
            stored = self.checkpoint.execute("SELECT outcome FROM checked WHERE photo_id=?", (photo_id,)).fetchone()
            self.assertEqual(stored, ("retry",))  # Intent precedes the external upload.
            started.append(photo_id)
            if len(started) == 3:
                first_started.set()
            await first_started.wait()
            if photo_id == "0":
                await finish_first.wait()
            finished.append(photo_id)
            if len(finished) == 4:
                others_finished.set()
            return "linked"

        with (patch("flickr_nas_backup.pending", return_value=self.rows),
              patch("flickr_nas_backup.copy_to_flickr", side_effect=upload)):
            page = asyncio.create_task(self.batch())
            try:
                await asyncio.wait_for(others_finished.wait(), timeout=1)
                self.assertEqual(started, ["0", "1", "2", "3", "4"])
                self.assertEqual(self.gate.peak_in_flight, 3)
                self.assertFalse(page.done())
                self.assertEqual(self.checkpoint.execute(
                    "SELECT outcome, count(*) FROM checked GROUP BY outcome ORDER BY outcome"
                ).fetchall(), [("linked", 4), ("retry", 1)])
            finally:
                finish_first.set()
                self.assertEqual(await asyncio.wait_for(page, timeout=1), "4")
        self.assertEqual(self.counter["linked"], 5)

    async def test_cancelled_batch_leaves_every_started_upload_due_for_reconciliation(self):
        ready = asyncio.Event()
        running = 0

        async def upload(*args, **kwargs):
            nonlocal running
            running += 1
            if running == 3:
                ready.set()
            await asyncio.Future()

        with (patch("flickr_nas_backup.pending", return_value=self.rows),
              patch("flickr_nas_backup.copy_to_flickr", side_effect=upload)):
            page = asyncio.create_task(self.batch())
            await asyncio.wait_for(ready.wait(), timeout=1)
            page.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await page
        self.assertEqual(self.gate.in_flight, 0)
        self.assertEqual(self.checkpoint.execute(
            "SELECT photo_id, outcome, attempts FROM checked ORDER BY photo_id"
        ).fetchall(), [("0", "retry", 1), ("1", "retry", 1), ("2", "retry", 1)])

    async def test_provider_throttle_sets_a_cooldown_for_the_whole_worker(self):
        with (patch("flickr_nas_backup.pending", return_value=self.rows[:1]),
              patch("flickr_nas_backup.copy_to_flickr", side_effect=FlickrUploadUnavailable(500))):
            self.assertEqual(await self.batch(), "0")
        self.assertGreater(self.gate.resume_at, 0)
        self.assertEqual(self.counter["retry"], 1)
        stored = self.checkpoint.execute("SELECT outcome FROM checked WHERE photo_id='0'").fetchone()
        self.assertEqual(stored, ("retry",))

    def test_provider_cooldowns_only_apply_to_overload_signals(self):
        self.assertEqual(upload_retry_delay(429, "", "120"), 120)
        self.assertEqual(upload_retry_delay(503, "", "invalid"), 60)
        self.assertEqual(upload_retry_delay(200, '<rsp stat="fail"><err code="105"/></rsp>', None), 60)
        self.assertIsNone(upload_retry_delay(200, '<rsp stat="fail"><err code="9"/></rsp>', None))
        self.assertIsNone(upload_retry_delay(400, "", "120"))

    async def test_backup_uses_the_shared_http_client_for_success_and_cooldown(self):
        import httpx
        import main

        client = Mock()
        client.post = AsyncMock(side_effect=[
            httpx.Response(429, headers={"Retry-After": "120"}, text="unavailable"),
            httpx.Response(200, text="<rsp stat='ok'><photoid>123</photoid></rsp>"),
        ])
        credentials = {"user_id": "owner", "oauth_token": "token", "oauth_secret": "secret"}
        with (tempfile.TemporaryDirectory() as root,
              patch.object(main, "_verify_household_flickr_destination", new_callable=AsyncMock)):
            photo = Path(root) / "photo.jpg"
            photo.write_bytes(b"fixture photo")
            options = dict(deduplicate=True, upload_client=client, privacy="private")
            with self.assertRaises(FlickrUploadUnavailable) as error:
                await main._upload_to_flickr(str(photo), photo.name, "", "", credentials, **options)
            self.assertEqual(error.exception.retry_after, 120)
            self.assertEqual(await main._upload_to_flickr(str(photo), photo.name, "", "", credentials, **options), "123")
        self.assertEqual(client.post.await_count, 2)
        self.assertEqual(client.post.await_args.kwargs["data"]["is_public"], "0")
