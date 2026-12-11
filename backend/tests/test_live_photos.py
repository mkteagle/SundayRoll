import unittest

from backfill_live_photos import output_identifiers
from capture_date import Capture, capture_from_ffprobe
from live_photos import QUICKTIME_CONTENT_ID, content_identifier


class LivePhotoTests(unittest.TestCase):
    identifier = "162ccaf9-dde9-40ab-9763-bece5e8f62d2"

    def test_capture_metadata_keeps_pairing_identifier(self):
        result = capture_from_ffprobe({"format": {"duration": "2", "tags": {
            QUICKTIME_CONTENT_ID: self.identifier.upper(),
        }}})
        self.assertEqual(result.live_photo_content_id, self.identifier)
        self.assertEqual(Capture().or_else(result).live_photo_content_id, self.identifier)

    def test_duration_and_generic_encoder_metadata_do_not_identify_live_photos(self):
        result = capture_from_ffprobe({"format": {"duration": "2", "tags": {
            "content_identifier": self.identifier, QUICKTIME_CONTENT_ID: " ",
        }}})
        self.assertIsNone(result.live_photo_content_id)
        self.assertIsNone(content_identifier("00000000-0000-0000-0000-000000000000"))

    def test_exiftool_records_only_canonical_pairing_ids(self):
        rows = [{"SourceFile": "live.mov", "ContentIdentifier": self.identifier},
                {"SourceFile": "normal.mov"}, {"SourceFile": "bad.mov", "ContentIdentifier": "unrelated"}]
        self.assertEqual(output_identifiers(rows), {"live.mov": self.identifier, "normal.mov": None, "bad.mov": None})
