import asyncio
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
import uuid
from unittest.mock import AsyncMock, Mock, patch

import video_mirror as video
from migrate_video_originals import migrate_one
from storage import LocalStorageProvider


class VideoTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        env = patch.dict(os.environ, PHOTO_STORAGE_ROOT=str(self.root))
        env.start()
        self.addCleanup(env.stop)
        self.id = str(uuid.uuid4())
        self.directory = video.queue_root() / self.id

    def enqueue(self):
        video.enqueue(self.id, 'source.mov', sha256(b'original').hexdigest(), 'Movie', '', 'private')
        return json.loads((self.directory / 'manifest.json').read_text())

    def ready(self):
        manifest = self.enqueue()
        manifest.update(state='ready', parts=[dict(number=i, start=(i-1)*540, duration=540,
                                                  state='ready') for i in (1, 2)])
        video.save(self.directory / 'manifest.json', manifest)
        return manifest

    def api(self):
        api = Mock()
        api.get_flickr_credentials.return_value = {'user_id': 'owner'}
        api._upload_to_flickr = AsyncMock(side_effect=['101', '102'])
        api.db_query.return_value = []
        return api

    def test_reported_sources_have_complete_numbered_coverage(self):
        for duration, count in [(1368, 3), (2738, 6), (4982, 10), (849, 2), (707, 2), (540, 1), (540.01, 2)]:
            plan = video.part_plan(duration)
            self.assertEqual(len(plan), count)
            self.assertAlmostEqual(sum(length for _, length in plan), duration)
            self.assertTrue(all(0 < length <= 540 for _, length in plan))
        for duration in [0, -1, float('nan'), float('inf')]:
            with self.assertRaises(ValueError):
                video.part_plan(duration)

    def test_enqueue_is_idempotent_and_does_not_wait_for_busy_worker(self):
        self.enqueue()
        with video.locked(self.directory), patch.object(video, 'probe') as probe:
            self.enqueue()
        probe.assert_not_called()
        with self.assertRaises(ValueError):
            video.enqueue(self.id, 'source.mov', 'different', '', '', 'public')

    def test_video_original_and_legacy_migration_keep_album_and_catalog_links(self):
        source = self.root / 'camera.MOV'
        source.write_bytes(b'original')
        provider = LocalStorageProvider(self.root)
        stored = provider.store_file(self.id, source, source.name)
        self.assertTrue(stored.provider_key.startswith('videos/'))
        legacy = self.root / self.id[:2] / self.id / 'original.mov'
        legacy.parent.mkdir(parents=True)
        os.rename(stored.local_path, legacy)
        key = legacy.relative_to(self.root).as_posix()
        album = provider.link_into_album('family', key, source.name)
        migrate_one(self.root, legacy)
        self.assertFalse(legacy.is_symlink())
        migrate_one(self.root, legacy, apply=True)
        migrate_one(self.root, legacy, apply=True)
        self.assertEqual(provider.resolve_local_path(key).read_bytes(), b'original')
        self.assertEqual((self.root / album).read_bytes(), b'original')
        self.assertTrue(legacy.is_symlink())

    def test_limit_gate_rejects_oversize_and_long_cached_parts(self):
        for size, duration in [(950000001, 50), (123, 600)]:
            with patch.object(video, 'probe', return_value=dict(size=size, duration=duration)):
                with self.assertRaises(ValueError):
                    video.validate_part(Path('cached.mp4'))

    def test_partial_upload_receipt_survives_and_requires_reconciliation(self):
        manifest = self.ready()
        api = self.api()
        api._upload_to_flickr.side_effect = ['101', TimeoutError('response lost')]
        with patch.object(video, 'validate_part'):
            asyncio.run(video.run_pass('upload', api))
        saved = json.loads((self.directory / 'manifest.json').read_text())
        self.assertEqual(saved['parts'][0]['flickr_id'], '101')
        self.assertEqual(saved['state'], 'needs_reconciliation')
        self.assertFalse(saved['complete'])
        api._record_flickr_copy.assert_not_called()
        video.reconcile_part(self.id, 2, flickr_id='102')
        asyncio.run(video.run_pass('upload', api))
        self.assertEqual(api._upload_to_flickr.await_count, 2)
        api._record_flickr_copy.assert_called_once_with(self.id, '101', 'owner')
        self.assertTrue(json.loads((self.directory / 'manifest.json').read_text())['complete'])

    def test_crash_after_upload_intent_does_not_reupload(self):
        manifest = self.ready()
        manifest['parts'][0]['state'] = 'uploading'
        video.save(self.directory / 'manifest.json', manifest)
        api = self.api()
        asyncio.run(video.run_pass('upload', api))
        api._upload_to_flickr.assert_not_called()
        self.assertEqual(json.loads((self.directory / 'manifest.json').read_text())['state'], 'needs_reconciliation')

    def test_changed_destination_is_rejected_before_upload(self):
        manifest = self.ready()
        manifest['owner_id'] = 'different-owner'
        api = self.api()
        with self.assertRaises(ValueError):
            asyncio.run(video.upload(self.directory, manifest, api))
        api._upload_to_flickr.assert_not_called()

    def test_busy_video_does_not_block_other_jobs(self):
        self.ready()
        with video.locked(self.directory), patch.object(video, 'upload', new_callable=AsyncMock) as upload:
            asyncio.run(video.run_pass('upload', self.api()))
        upload.assert_not_called()

    def test_failed_conversion_keeps_original_and_retries(self):
        (self.root / 'source.mov').write_bytes(b'original')
        self.enqueue()
        with patch.object(video, 'probe', return_value=dict(size=8, duration=10)), \
             patch.object(video, 'convert', side_effect=RuntimeError('encoder failed')):
            asyncio.run(video.run_pass('convert'))
        manifest = json.loads((self.directory / 'manifest.json').read_text())
        self.assertEqual(manifest['state'], 'queued')
        self.assertIn('encoder failed', manifest['error'])
        self.assertEqual((self.root / 'source.mov').read_bytes(), b'original')

    def test_changed_original_is_never_converted(self):
        self.enqueue()
        (self.root / 'source.mov').write_bytes(b'changed')
        with patch.object(video, 'convert') as convert:
            asyncio.run(video.run_pass('convert'))
        convert.assert_not_called()
        self.assertIn('checksum changed', json.loads((self.directory / 'manifest.json').read_text())['error'])

    def test_failed_job_does_not_block_next_conversion(self):
        self.enqueue()
        second = str(uuid.uuid4())
        video.enqueue(second, 'second.mov', 'checksum', '', '', 'private')
        with patch.object(video, 'prepare', side_effect=[RuntimeError('bad video'), None]) as prepare:
            asyncio.run(video.run_pass('convert'))
        self.assertEqual(prepare.call_count, 2)

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'ffmpeg required')
    def test_real_conversion_preflight_and_upload_restart(self):
        source = self.root / 'source.mov'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=128x96:rate=10',
                        '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2.5', '-c:v', 'libx264',
                        '-c:a', 'aac', str(source)], check=True)
        original = source.read_bytes()
        video.enqueue(self.id, 'source.mov', sha256(original).hexdigest(), 'Movie', '', 'private')
        # Exercise multiple real segments without encoding a nine-minute fixture.
        with patch.object(video, 'PART_SECONDS', 2):
            asyncio.run(video.run_pass('convert'))
        manifest = json.loads((self.directory / 'manifest.json').read_text())
        self.assertEqual(len(manifest['parts']), 2)
        self.assertEqual(manifest['state'], 'ready')
        api = self.api()
        asyncio.run(video.run_pass('upload', api))
        self.assertEqual(api._upload_to_flickr.await_count, 2)
        self.assertEqual(source.read_bytes(), original)
        self.assertFalse(list(self.directory.glob('*.mp4')))
        asyncio.run(video.run_pass('upload', api))
        self.assertEqual(api._upload_to_flickr.await_count, 2)


if __name__ == '__main__':
    unittest.main()
