"""Match exported UGREEN categories to the existing Kindred photo catalog."""

import argparse
from contextlib import closing
import gzip
import json
import os

import psycopg2


def match_exported_photos(cursor, source_key):
    cursor.execute("ANALYZE ugreen_export")
    cursor.execute("""
        CREATE TEMP TABLE ugreen_candidates ON COMMIT DROP AS
        SELECT u.ugreen_photo_id, k.photo_id,
               count(*) OVER (PARTITION BY u.ugreen_photo_id) AS source_targets,
               count(*) OVER (PARTITION BY k.photo_id) AS target_sources
        FROM (SELECT DISTINCT ugreen_photo_id, relative_path, byte_size FROM ugreen_export) u
        JOIN nas_source_files k ON k.source_key = %s
            AND k.relative_path = u.relative_path AND k.byte_size = u.byte_size
    """, (source_key,))


def import_categories(connection, export, source_key, apply=False):
    with connection, connection.cursor() as cursor:
        cursor.execute("SET LOCAL max_parallel_workers_per_gather = 0")
        if apply:
            cursor.execute("SELECT pg_try_advisory_xact_lock(4921733106)")
            if not cursor.fetchone()[0]:
                raise RuntimeError("A UGREEN sync is already running")

        cursor.execute("""
            CREATE TEMP TABLE ugreen_export (
                ugreen_photo_id BIGINT NOT NULL,
                relative_path TEXT NOT NULL,
                byte_size BIGINT NOT NULL CHECK (byte_size > 0),
                source_label TEXT NOT NULL CHECK (source_label <> '')
            ) ON COMMIT DROP
        """)
        cursor.copy_expert("COPY ugreen_export FROM STDIN WITH (FORMAT CSV, HEADER MATCH, ENCODING 'UTF8')", export)
        match_exported_photos(cursor, source_key)
        cursor.execute("""
            CREATE TEMP TABLE ugreen_next_categories ON COMMIT DROP AS
            SELECT DISTINCT e.source_label, c.photo_id
            FROM ugreen_export e JOIN ugreen_candidates c USING (ugreen_photo_id)
            WHERE c.source_targets = 1 AND c.target_sources = 1
        """)
        cursor.execute("""
            SELECT (SELECT count(DISTINCT ugreen_photo_id) FROM ugreen_export),
                   (SELECT count(DISTINCT ugreen_photo_id) FROM ugreen_candidates
                    WHERE source_targets > 1 OR target_sources > 1),
                   count(DISTINCT photo_id), count(DISTINCT source_label), count(*)
            FROM ugreen_next_categories
        """)
        source_photos, ambiguous, matched, categories, links = cursor.fetchone()
        if not matched:
            raise RuntimeError("No categorized photos match this Kindred library by path and size")
        if apply:
            publish_categories(cursor, source_key)
        return {"source_photos": source_photos, "matched_photos": matched,
                "unmatched_photos": source_photos - matched - ambiguous, "ambiguous_photos": ambiguous,
                "categories": categories, "category_links": links, "applied": apply}


def publish_categories(cursor, source_key):
    cursor.execute("ANALYZE ugreen_next_categories")
    cursor.execute("""
        DELETE FROM ugreen_category_photos existing
        WHERE existing.source_key = %s AND NOT EXISTS (
            SELECT 1 FROM ugreen_next_categories incoming
            WHERE incoming.source_label = existing.source_label AND incoming.photo_id = existing.photo_id
        )
    """, (source_key,))
    cursor.execute("""
        INSERT INTO ugreen_category_photos (source_key, source_label, photo_id)
        SELECT %s, source_label, photo_id FROM ugreen_next_categories
        ON CONFLICT DO NOTHING
    """, (source_key,))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", help="Gzip CSV created by export_ugreen_categories.py")
    parser.add_argument("--source-key", required=True, help="Kindred NAS source key")
    parser.add_argument("--apply", action="store_true", help="Publish the verified category assignments")
    options = parser.parse_args()
    try:
        with closing(psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=8)) as connection:
            with gzip.open(options.export, "rb") as export:
                print(json.dumps(import_categories(connection, export, options.source_key, options.apply)))
    except RuntimeError as error:
        print(error)
        return 1
    except (KeyError, psycopg2.Error, OSError) as error:
        print(f"UGREEN category import failed ({type(error).__name__})")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
