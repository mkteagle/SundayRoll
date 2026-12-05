import unittest
from unittest.mock import Mock

from categorization_log import describe_error, events


class CategorizationLogTests(unittest.TestCase):
    def test_error_detail_omits_raw_paths_and_credentials(self):
        source = describe_error(OSError("failed /data/library/private.jpg"), "reading the source image")
        self.assertEqual(source.code, "source_read_failed")
        self.assertNotIn("/data/library", str(source))
        model = describe_error(RuntimeError("secret=abc"), "detecting objects")
        self.assertIn("detecting objects", str(model))
        self.assertNotIn("secret", str(model))

    def test_list_pages_use_event_ids_and_have_open_and_history_modes(self):
        query = Mock(return_value=[{"id": 7}, {"id": 6}, {"id": 5}])
        self.assertEqual(events(query, before=10, limit=2),
                         {"events": [{"id": 7}, {"id": 6}], "next_before": 6})
        self.assertIn("source.ml_error IS NOT NULL", query.call_args.args[0])
        self.assertEqual(query.call_args.args[1], (10, 3))
        events(query, history=True)
        self.assertNotIn("source.ml_error IS NOT NULL", query.call_args.args[0])
