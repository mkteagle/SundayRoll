from contextlib import closing
from datetime import datetime, timezone
import os
from uuid import uuid4

import psycopg2
from psycopg2.extras import RealDictCursor
import pytest

from pipeline_catalog import file_progress, flickr_coverage

OWNER = "verified-household"


@pytest.fixture
def catalog():
    dsn = os.environ.get("SUNDAYROLL_PIPELINE_TEST_DSN")
    if not dsn:
        pytest.skip("Set SUNDAYROLL_PIPELINE_TEST_DSN to run the PostgreSQL coverage checks")
    with closing(psycopg2.connect(dsn)) as connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
        cursor.execute("""
            CREATE TEMP TABLE photos (id uuid PRIMARY KEY, original_filename text, title text,
                media_kind text, legacy_photo_id text, created_at timestamptz DEFAULT now());
            CREATE TEMP TABLE photo_copies (photo_id uuid, provider text, status text,
                provider_key text, byte_size bigint, provider_owner_id text, last_synced_at timestamptz,
                UNIQUE (photo_id, provider));
            CREATE TEMP TABLE nas_source_files (photo_id uuid PRIMARY KEY, created_at timestamptz DEFAULT now(),
                preview_ready_at timestamptz, preview_error text);
            CREATE TEMP TABLE nas_photo_r2_jobs (photo_id uuid PRIMARY KEY, due_at timestamptz, attempts integer);
            CREATE TEMP TABLE r2_thumbnail_objects (bucket text, object_key text, PRIMARY KEY (bucket, object_key));
        """)

        def query(sql, values):
            cursor.execute(sql, values)
            return cursor.fetchall()

        def add(filename, *, size=1000, kind="photo", receipt=None, legacy=None, nas="available"):
            photo_id = str(uuid4())
            cursor.execute("INSERT INTO photos (id, original_filename, media_kind, legacy_photo_id) VALUES (%s,%s,%s,%s)",
                           (photo_id, filename, kind, legacy))
            cursor.execute("INSERT INTO photo_copies VALUES (%s,'nas',%s,%s,%s,NULL,NULL)",
                           (photo_id, nas, f"library/folder/{filename or 'original.MOV'}", size))
            if receipt:
                cursor.execute("INSERT INTO photo_copies VALUES (%s,'flickr',%s,%s,NULL,%s,now())",
                               (photo_id, *receipt))
            return photo_id

        yield query, add, cursor


def test_coverage_counts_eligible_nas_originals_and_review_separately(catalog):
    query, add, _ = catalog
    add("ready.JPG", receipt=("available", "one", OWNER))
    add("already backed up.dng", receipt=("available", "two", OWNER))
    add("other owner.jpg", receipt=("available", "three", "old-account"))
    add("unknown owner.jpg", receipt=("available", "four", None))
    add("legacy.jpg", legacy="legacy")
    add("deleted.jpg", receipt=("deleted", "five", OWNER))
    add("raw.dng")
    add(".jpg")
    add("huge.png", size=200_000_001)
    add("illustration.v2.GIF")
    add(None, kind="video", size=1_000_000_000)
    add("wrong provider.mov", kind="video", nas="deleted")
    add("empty.png", size=0)

    result = flickr_coverage(query, OWNER)
    assert {key: value for key, value in result.items() if key != "measured_at"} == {
        "backed_up": 2, "pending": 2, "needs_review": 3, "outside_queue": 4, "remaining": 5, "total": 7,
    }


def test_file_progress_distinguishes_ready_previews_from_retrying_publication(catalog):
    query, add, cursor = catalog
    photo_id = add("Beach.jpg", receipt=("available", "beach", OWNER))
    now = datetime(2026, 12, 10, tzinfo=timezone.utc)
    cursor.execute("INSERT INTO nas_source_files (photo_id,preview_ready_at) VALUES (%s,%s)", (photo_id, now))
    cursor.execute("INSERT INTO r2_thumbnail_objects VALUES ('live',%s)", (f"thumbnails/v1/{photo_id}.jpg",))
    cursor.execute("INSERT INTO nas_photo_r2_jobs VALUES (%s,%s,1)", (photo_id, now))

    report = file_progress(query, photo_id, OWNER, "live")
    assert report["filename"] == "Beach.jpg"
    assert report["preview"] == {"state": "complete", "completed_at": now}
    assert report["thumbnail"] == {"state": "retry", "retry_at": now}
    assert report["flickr"]["state"] == "backed_up"

    cursor.execute("DELETE FROM nas_photo_r2_jobs")
    assert file_progress(query, photo_id, OWNER, "live")["thumbnail"]["state"] == "complete"
    assert file_progress(query, photo_id, OWNER, "old")["thumbnail"]["state"] == "waiting"
    assert file_progress(query, photo_id, None)["flickr"]["state"] == "disconnected"
    assert file_progress(query, str(uuid4()), OWNER) is None
