import asyncio
import unittest
from unittest.mock import AsyncMock, Mock, patch
import database_retry


class OperationalError(Exception):
    __module__ = 'psycopg2'
    pgcode = None


class RetryTests(unittest.TestCase):
    def test_recovery_retries_same_operation_after_wait(self):
        operation = Mock(side_effect=[OperationalError('connection refused'),
                                      OperationalError('database system is in recovery mode'), 'receipt'])
        with patch.object(database_retry.asyncio, 'sleep', new_callable=AsyncMock) as sleep:
            result = asyncio.run(database_retry.call(operation, delays=(5, 10)))
        self.assertEqual(result, 'receipt')
        self.assertEqual(operation.call_count, 3)
        self.assertEqual([call.args[0] for call in sleep.await_args_list], [5, 10])

    def test_permanent_errors_are_not_retried(self):
        for exception in (ValueError('bad SQL'), OperationalError('password authentication failed')):
            operation = Mock(side_effect=exception)
            with patch.object(database_retry.asyncio, 'sleep', new_callable=AsyncMock) as sleep:
                with self.assertRaises(type(exception)):
                    asyncio.run(database_retry.call(operation))
            operation.assert_called_once()
            sleep.assert_not_awaited()

    def test_exhausted_outage_is_bounded_and_retains_original_cause(self):
        error = OperationalError('server closed the connection unexpectedly')
        operation = Mock(side_effect=error)
        with patch.object(database_retry.asyncio, 'sleep', new_callable=AsyncMock) as sleep:
            with self.assertRaises(database_retry.DatabaseUnavailable) as raised:
                asyncio.run(database_retry.call(operation, delays=(5, 10)))
        self.assertIs(raised.exception.__cause__, error)
        self.assertEqual(operation.call_count, 3)
        self.assertEqual(sleep.await_count, 2)

    def test_sqlstate_distinguishes_recovery_from_authentication(self):
        error = OperationalError('opaque server message')
        error.pgcode = '57P03'
        self.assertTrue(database_retry.transient(error))
        error.pgcode = '28P01'
        self.assertFalse(database_retry.transient(error))

    def test_database_record_retry_never_repeats_remote_upload(self):
        import sys
        from pathlib import Path
        import tempfile
        import staged_import
        main = Mock()
        main._store_nas_original.return_value = {'kindred_photo_id': 'local', 'deduplicated': False}
        main._existing_flickr_copy.return_value = None
        main.get_flickr_credentials.return_value = {'user_id': 'owner'}
        main._upload_to_flickr = AsyncMock(return_value='remote')
        main._record_flickr_copy.side_effect = [OperationalError('connection refused'), None]
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'one.jpg'
            source.write_bytes(b'original')
            with patch.dict('os.environ', {'KINDRED_WORKER_DATA': directory}), patch.dict(sys.modules, {'main': main}), patch.object(database_retry.asyncio, 'sleep', new_callable=AsyncMock):
                receipt = asyncio.run(staged_import.import_one(source, analyze=False, mirror_flickr=True, privacy='private'))
        self.assertEqual(receipt['flickr_photo_id'], 'remote')
        main._upload_to_flickr.assert_awaited_once()
        self.assertEqual(main._record_flickr_copy.call_count, 2)

    def test_exhausted_outage_stops_pass_without_marking_files_failed(self):
        from pathlib import Path
        import tempfile
        import staged_import
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / 'imports'
            source.mkdir()
            for name in ('one.jpg', 'two.jpg'):
                (source / name).write_bytes(b'original')
            args = staged_import.parser().parse_args([str(source), '--progress', str(root / 'progress.json')])
            progress = {'completed': {}, 'failed': {}}
            with patch.dict('os.environ', {'PHOTO_STORAGE_ROOT': str(root / 'originals')}), \
                 patch.object(staged_import, 'load_progress', return_value=progress), \
                 patch.object(staged_import, 'import_one', AsyncMock(side_effect=database_retry.DatabaseUnavailable('offline'))) as importer, \
                 patch.object(staged_import, 'save_progress') as save:
                result = asyncio.run(staged_import._run(args))
            self.assertEqual(result, 1)
            importer.assert_awaited_once()
            self.assertEqual(progress['failed'], {})
            save.assert_not_called()

    def test_saved_remote_id_survives_exhausted_database_outage_and_second_pass(self):
        import sys
        from pathlib import Path
        import tempfile
        import staged_import
        main = Mock()
        main._store_nas_original.return_value = {'kindred_photo_id': 'local', 'deduplicated': True}
        main._existing_flickr_copy.return_value = None
        main.get_flickr_credentials.return_value = {'user_id': 'owner'}
        main._upload_to_flickr = AsyncMock(return_value='remote')
        main._record_flickr_copy.side_effect = OperationalError('database system is not yet accepting connections')
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'one.jpg'
            source.write_bytes(b'original')
            with patch.dict('os.environ', {'KINDRED_WORKER_DATA': directory}), patch.dict(sys.modules, {'main': main}), \
                 patch.object(database_retry.asyncio, 'sleep', new_callable=AsyncMock):
                with self.assertRaises(database_retry.DatabaseUnavailable):
                    asyncio.run(staged_import.import_one(source, analyze=False, mirror_flickr=True, privacy='private'))
                self.assertEqual(database_retry.recorded_flickr_result('local', 'owner'), 'remote')
                main._record_flickr_copy.side_effect = None
                receipt = asyncio.run(staged_import.import_one(source, analyze=False, mirror_flickr=True, privacy='private'))
            main._upload_to_flickr.assert_awaited_once()
            self.assertEqual(receipt['flickr_photo_id'], 'remote')

    def test_actual_recovery_messages_are_transient(self):
        for message in ('database system is not yet accepting connections',
                        'Consistent recovery state has not been yet reached.'):
            self.assertTrue(database_retry.transient(OperationalError(message)))
