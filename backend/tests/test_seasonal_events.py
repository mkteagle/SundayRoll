from datetime import date
import os

import pytest

from seasonal_events import easter_sunday, holiday_matches


@pytest.mark.parametrize(("year", "month", "day"), [
    (1900, 4, 15),
    (2010, 4, 4),
    (2024, 3, 31),
    (2025, 4, 20),
    (2026, 4, 5),
    (2038, 4, 25),
])
def test_easter_uses_the_gregorian_calendar(year, month, day):
    assert easter_sunday(year) == date(year, month, day)


@pytest.mark.parametrize(("holiday", "year", "expected"), [
    ("christmas", 2007, ["album", "label", "title"]),
    ("christmas", None, ["album", "label", "title"]),
    ("halloween", 2007, ["halloween-day"]),
    ("christmas-cards", None, ["card-album-path", "card-halloween", "card-title", "card-undated"]),
    ("christmas-cards", 2006, ["card-title"]),
    ("christmas-cards", 2007, ["card-album-path", "card-halloween"]),
    ("christmas-cards", 0, ["card-undated"]),
])
def test_seasonal_membership(holiday, year, expected):
    database_url = os.environ.get("SEASONAL_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("PostgreSQL with pgvector is required")
    psycopg2 = pytest.importorskip("psycopg2")

    matches, params = holiday_matches(holiday, year)
    with psycopg2.connect(database_url) as conn, conn.cursor() as cur:
        cur.execute(f"""
            WITH photos(id, taken_at, title, original_filename, description, legacy_photo_id, media_kind) AS (
                SELECT id, taken_at::timestamptz, title, '', '', NULL::text, 'photo'
                FROM (VALUES
                    ('christmas-day', '2007-12-25 12:00Z', 'Road trip'),
                    ('halloween-day', '2007-10-31 12:00Z', 'Road trip'),
                    ('gift', '2007-12-25 12:00Z', ''),
                    ('album', '2007-12-23 12:00Z', ''),
                    ('label', '2007-12-24 12:00Z', ''),
                    ('title', '2007-12-25 12:00Z', 'Christmas morning'),
                    ('card-title', '2007-12-25 12:00Z', '2006_Christmas_Card'),
                    ('card-album-path', '2007-12-25 12:00Z', 'Scan 001'),
                    ('card-halloween', '2007-10-31 12:00Z', 'Holiday card'),
                    ('card-undated', NULL, 'X-mas Card'),
                    ('out-of-season', '2007-06-01 12:00Z', 'Christmas tree')
                ) AS samples(id, taken_at, title)
            ),
            albums(id, name) AS (VALUES (1, 'Family Christmas')),
            album_photos(photo_id, album_id) AS (VALUES ('album', 1)),
            ugreen_category_photos(photo_id, source_label) AS (
                VALUES ('gift', 'gift'), ('label', 'Christmas tree')
            ),
            photo_copies(photo_id, provider_key, provider, status) AS (
                VALUES ('card-album-path', 'library/2007 - Christmas Cards/Scan 001.jpg', 'nas', 'available')
            ),
            photo_embeddings(photo_id, clip_embedding) AS (SELECT NULL::text, NULL::vector WHERE FALSE)
            SELECT photo_id FROM ({matches}) AS matched ORDER BY photo_id
        """, params)
        assert [row[0] for row in cur.fetchall()] == expected
