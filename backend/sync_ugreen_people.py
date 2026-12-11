"""Mirror existing UGREEN People albums from the shared NAS library."""

import argparse
from contextlib import closing
import json
from pathlib import Path
import tempfile

import psycopg2

from import_ugreen_categories import match_exported_photos
from sync_ugreen_categories import LIBRARY_FOLDERS, railway_url


SOURCE_COPY = f"""
    COPY (
        {LIBRARY_FOLDERS},
        shared_albums AS (
            SELECT a.uuid, a.uid, a.cover,
                   COALESCE(NULLIF(btrim(a.name_en), ''), NULLIF(btrim(a.name), '')) AS display_name
            FROM public.figure_album a
            WHERE a.uid = %(owner)s AND a.storage_type = %(album_type)s AND a.status = %(album_status)s
              AND a.hidden IS FALSE AND a.personal_photo_count = 0 AND a.shared_photo_count > 0
        )
        SELECT DISTINCT p.id AS ugreen_photo_id, d.prefix || p.file_name AS relative_path,
               p.size AS byte_size, a.uuid::uuid AS album_id, a.display_name,
               COALESCE(a.cover = p.id, false) AS is_cover
        FROM shared_albums a
        JOIN public.picture_figure f ON f.uuid = a.uuid AND f.uid = a.uid
        JOIN public.picture p ON p.id = f.picture_id AND p.storage_type = %(photo_type)s
        JOIN library_folders d ON d.id = p.folder_id
        WHERE p.size > 0 AND p.file_name NOT IN ('', '.', '..') AND strpos(p.file_name, '/') = 0
    ) TO STDOUT WITH (FORMAT CSV, HEADER true, ENCODING 'UTF8')
"""


def publish(cursor, source_key):
    cursor.execute("""
        INSERT INTO ugreen_people_albums (album_id, source_key, display_name, photo_count, cover_photo_id)
        SELECT album_id, %s, min(display_name), count(*),
               COALESCE(min(photo_id::text) FILTER (WHERE is_cover), min(photo_id::text))::uuid
        FROM ugreen_next_people GROUP BY album_id
        ON CONFLICT (album_id) DO UPDATE SET display_name = CASE
                WHEN ugreen_people_albums.display_name_edited THEN ugreen_people_albums.display_name
                ELSE EXCLUDED.display_name END,
            photo_count = EXCLUDED.photo_count, cover_photo_id = EXCLUDED.cover_photo_id
        WHERE ugreen_people_albums.source_key = EXCLUDED.source_key
          AND (ugreen_people_albums.display_name, ugreen_people_albums.photo_count, ugreen_people_albums.cover_photo_id)
              IS DISTINCT FROM (
                  CASE WHEN ugreen_people_albums.display_name_edited THEN ugreen_people_albums.display_name
                      ELSE EXCLUDED.display_name END,
                  EXCLUDED.photo_count, EXCLUDED.cover_photo_id)
    """, (source_key,))
    cursor.execute("""
        DELETE FROM ugreen_people_albums a WHERE a.source_key = %s
            AND NOT EXISTS (SELECT 1 FROM ugreen_next_people n WHERE n.album_id = a.album_id)
    """, (source_key,))
    cursor.execute("""
        DELETE FROM ugreen_people_photos p USING ugreen_people_albums a
        WHERE a.album_id = p.album_id AND a.source_key = %s AND NOT EXISTS (
            SELECT 1 FROM ugreen_next_people n WHERE n.album_id = p.album_id AND n.photo_id = p.photo_id
        )
    """, (source_key,))
    cursor.execute("""
        INSERT INTO ugreen_people_photos (album_id, photo_id)
        SELECT n.album_id, n.photo_id FROM ugreen_next_people n
        JOIN ugreen_people_albums a ON a.album_id = n.album_id AND a.source_key = %s
        ON CONFLICT DO NOTHING
    """, (source_key,))


def import_people(connection, export, source_key, apply):
    with connection, connection.cursor() as cursor:
        cursor.execute("SET LOCAL max_parallel_workers_per_gather = 0")
        if apply:
            cursor.execute("SELECT pg_try_advisory_xact_lock(4921733107)")
            if not cursor.fetchone()[0]:
                raise RuntimeError("A UGREEN People sync is already running")
        cursor.execute("""
            CREATE TEMP TABLE ugreen_export (
                ugreen_photo_id BIGINT NOT NULL, relative_path TEXT NOT NULL,
                byte_size BIGINT NOT NULL CHECK (byte_size > 0), album_id UUID NOT NULL,
                display_name TEXT, is_cover BOOLEAN NOT NULL
            ) ON COMMIT DROP
        """)
        cursor.copy_expert("COPY ugreen_export FROM STDIN WITH (FORMAT CSV, HEADER MATCH, ENCODING 'UTF8')", export)
        match_exported_photos(cursor, source_key)
        cursor.execute("""
            CREATE TEMP TABLE ugreen_next_people ON COMMIT DROP AS
            SELECT e.album_id, c.photo_id, min(e.display_name) AS display_name, bool_or(e.is_cover) AS is_cover
            FROM ugreen_export e JOIN ugreen_candidates c USING (ugreen_photo_id)
            WHERE c.source_targets = 1 AND c.target_sources = 1
            GROUP BY e.album_id, c.photo_id
        """)
        cursor.execute("""
            SELECT (SELECT count(DISTINCT ugreen_photo_id) FROM ugreen_export),
                   (SELECT count(DISTINCT ugreen_photo_id) FROM ugreen_candidates
                    WHERE source_targets > 1 OR target_sources > 1),
                   count(DISTINCT photo_id), count(DISTINCT album_id),
                   count(DISTINCT album_id) FILTER (WHERE display_name IS NOT NULL), count(*)
            FROM ugreen_next_people
        """)
        exported, ambiguous, matched, albums, named, links = cursor.fetchone()
        if not matched:
            raise RuntimeError("No saved People assignments match photos in this Kindred library")
        if apply:
            cursor.execute("CREATE UNIQUE INDEX ON ugreen_next_people (album_id, photo_id)")
            cursor.execute("ANALYZE ugreen_next_people")
            publish(cursor, source_key)
        return {"source_photos": exported, "matched_photos": matched,
                "ambiguous_photos": ambiguous, "unmatched_photos": exported - matched - ambiguous,
                "albums": albums, "named_albums": named, "photo_links": links, "applied": apply}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", required=True)
    parser.add_argument("--source-key", required=True)
    parser.add_argument("--owner-uid", type=int, required=True)
    parser.add_argument("--album-storage-type", type=int, required=True)
    parser.add_argument("--album-status", type=int, required=True)
    parser.add_argument("--shared-photo-storage-type", type=int, required=True)
    parser.add_argument("--reader-passfile", type=Path, default=Path.home() / ".kindred-ugreen" / "reader.pgpass")
    parser.add_argument("--kindred-env", type=Path)
    parser.add_argument("--apply", action="store_true")
    options = parser.parse_args()
    root = options.source_root.rstrip("/")
    if not root.startswith("/"):
        parser.error("--source-root must be an absolute NAS library path below /")

    try:
        source_config = dict(host="127.0.0.1", port=5434, dbname="photo2", user="kindred_ugreen_reader",
                             passfile=str(options.reader_passfile), connect_timeout=8)
        with tempfile.TemporaryFile() as export, closing(psycopg2.connect(**source_config)) as source:
            source.set_session(readonly=True)
            with source, source.cursor() as cursor:
                cursor.execute("SET LOCAL statement_timeout = '180s'")
                params = {"root": root, "owner": options.owner_uid, "album_type": options.album_storage_type,
                          "album_status": options.album_status, "photo_type": options.shared_photo_storage_type}
                cursor.copy_expert(cursor.mogrify(SOURCE_COPY, params).decode("utf-8"), export)
            export.seek(0)
            with closing(psycopg2.connect(railway_url(options.kindred_env), connect_timeout=8)) as target:
                print(json.dumps(import_people(target, export, options.source_key, options.apply)))
    except RuntimeError as error:
        print(error)
        return 1
    except (KeyError, psycopg2.Error, OSError) as error:
        print(f"UGREEN People sync failed ({type(error).__name__})")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
