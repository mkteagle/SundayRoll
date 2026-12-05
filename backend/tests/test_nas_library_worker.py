import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

with patch.dict(os.environ, {"KINDRED_IMPORT_SOURCE": str(Path(__file__).parent)}):
    import nas_library_worker as worker


class WorkerTests(unittest.TestCase):
    def test_import_worker_only_launches_the_importer(self):
        for result in (0, 1):
            with self.subTest(result=result):
                importer = Mock(pid=10)
                importer.wait.return_value = result
                importer.poll.return_value = result
                with patch.object(worker, 'launch', return_value=importer) as launch, \
                     patch.object(worker, 'status') as status:
                    self.assertEqual(worker.run_pass(), result)
                launch.assert_called_once()
                self.assertEqual(launch.call_args.args[0], 'import')
                self.assertEqual(status.call_args.kwargs['phase'], 'importing')

    def test_failed_pass_retries_without_reporting_completion(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(worker, 'DATA', Path(directory)), \
                 patch.object(worker, 'run_pass', side_effect=[1, 0]), \
                 patch.object(worker.time, 'sleep') as sleep, \
                 patch.object(worker, 'status') as status:
                self.assertEqual(worker.run(), 0)
        self.assertEqual(status.call_args_list[0].kwargs['phase'], 'retry_wait')
        self.assertEqual(status.call_args_list[-1].kwargs['phase'], 'complete')
        sleep.assert_called_once_with(300)
