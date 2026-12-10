import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from flickr_nas_backup import ZERO_UUID, pending, run, supported
from flickr_upload_response import duplicate_photo_id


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
                apply=True, watch=False, new_since=None, registered_since=None,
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
