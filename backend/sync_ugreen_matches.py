"""Reconcile a UGREEN PostgreSQL mirror with Kindred's existing NAS catalog."""

import argparse
from contextlib import closing
import json
import os
import tempfile

import psycopg2


SOURCE_COPY = """
    COPY (
        WITH library_folders AS (
            SELECT id, CASE WHEN rtrim(path, '/') = %(root)s THEN ''
                           ELSE substr(rtrim(path, '/'), length(%(root)s) + 2) || '/'
                       END AS prefix
            FROM public.folder
            WHERE rtrim(path, '/') = %(root)s OR starts_with(path, %(root)s || '/')
        )
        SELECT p.id, f.prefix || p.file_name, p.size
        FROM public.picture p JOIN library_folders f ON f.id = p.folder_id
        WHERE p.file_name <> '' AND strpos(p.file_name, '/') = 0
          AND p.file_name NOT IN ('.', '..')
    ) TO STDOUT
"""

MATCH_CANDIDATES = """
    CREATE TEMP TABLE ugreen_candidates ON COMMIT DROP AS
    SELECT u.ugreen_photo_id, k.photo_id,
           count(*) OVER (PARTITION BY u.ugreen_photo_id) AS source_targets,
           count(*) OVER (PARTITION BY k.photo_id) AS target_sources
    FROM ugreen_paths u
    JOIN nas_source_files k
      ON k.source_key = %s AND k.relative_path = u.relative_path AND k.byte_size = u.byte_size
    WHERE u.byte_size > 0
"""


def reconcile(source, target, root, source_key, apply=False):
    with tempfile.TemporaryFile() as export:
        with source, source.cursor() as cursor:
            cursor.copy_expert(cursor.mogrify(SOURCE_COPY, {"root": root}).decode(), export)
        export.seek(0)
        with target, target.cursor() as cursor:
            if apply:
                cursor.execute("SELECT pg_try_advisory_xact_lock(4921733106)")
                if not cursor.fetchone()[0]:
                    raise RuntimeError("A UGREEN match sync is already running")
            cursor.execute("""
                CREATE TEMP TABLE ugreen_paths (
                    ugreen_photo_id BIGINT NOT NULL, relative_path TEXT NOT NULL, byte_size BIGINT
                ) ON COMMIT DROP
            """)
            cursor.copy_expert("COPY ugreen_paths FROM STDIN", export)
            cursor.execute("ANALYZE ugreen_paths")
            cursor.execute(MATCH_CANDIDATES, (source_key,))
            cursor.execute("SELECT count(*) FROM ugreen_paths")
            total = cursor.fetchone()[0]
            cursor.execute("""
                SELECT count(*) FILTER (WHERE source_targets = 1 AND target_sources = 1),
                       count(DISTINCT ugreen_photo_id) FILTER (WHERE source_targets > 1 OR target_sources > 1)
                FROM ugreen_candidates
            """)
            matched, ambiguous = cursor.fetchone()
            if apply:
                if not matched:
                    raise RuntimeError("The source root and Kindred catalog have no verified matches")
                publish_matches(cursor)
            return {"source_rows": total, "matched": matched, "ambiguous": ambiguous,
                    "unmatched": total - matched - ambiguous, "applied": apply}


def publish_matches(cursor):
    cursor.execute("""
        CREATE UNIQUE INDEX ugreen_candidates_matching_ids
        ON ugreen_candidates(ugreen_photo_id) WHERE source_targets = 1 AND target_sources = 1
    """)
    cursor.execute("ANALYZE ugreen_candidates")
    cursor.execute("""
        DELETE FROM ugreen_photo_matches previous
        WHERE NOT EXISTS (
            SELECT 1 FROM ugreen_candidates next
            WHERE next.source_targets = 1 AND next.target_sources = 1
              AND next.ugreen_photo_id = previous.ugreen_photo_id AND next.photo_id = previous.photo_id
        )
    """)
    cursor.execute("""
        INSERT INTO ugreen_photo_matches (ugreen_photo_id, photo_id)
        SELECT ugreen_photo_id, photo_id FROM ugreen_candidates
        WHERE source_targets = 1 AND target_sources = 1
        ON CONFLICT (ugreen_photo_id) DO NOTHING
    """)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", default=os.environ.get("UGREEN_LIBRARY_ROOT"),
                        help="Absolute NAS library path recorded by UGREEN")
    parser.add_argument("--kindred-source", default=os.environ.get("KINDRED_NAS_SOURCE_KEY"),
                        help="Kindred's NAS source key for the same folder")
    parser.add_argument("--apply", action="store_true", help="Refresh the verified photo mappings")
    options = parser.parse_args()
    root = (options.source_root or "").rstrip("/")
    if not root.startswith("/"):
        parser.error("--source-root must be an absolute library path below /")
    if not options.kindred_source:
        parser.error("--kindred-source is required")
    try:
        with closing(psycopg2.connect(os.environ["UGREEN_DATABASE_URL"], connect_timeout=8)) as source, \
             closing(psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=8)) as target:
            source.set_session(readonly=True)
            summary = reconcile(source, target, root, options.kindred_source, options.apply)
        print(json.dumps(summary))
    except RuntimeError as error:
        print(str(error))
        return 1
    except (KeyError, psycopg2.Error, OSError) as error:
        print(f"UGREEN match sync failed ({type(error).__name__})")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
