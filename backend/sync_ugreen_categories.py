"""Refresh Kindred categories from UGREEN's local, read-only PostgreSQL account."""

import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import tempfile

import psycopg2

from import_ugreen_categories import import_categories


LIBRARY_FOLDERS = """
    WITH library_folders AS (
        SELECT id, CASE WHEN rtrim(path, '/') = %(root)s THEN ''
                       ELSE substr(rtrim(path, '/'), length(%(root)s) + 2) || '/'
                   END AS prefix
        FROM public.folder
        WHERE rtrim(path, '/') = %(root)s OR starts_with(path, %(root)s || '/')
    )
"""

SOURCE_COPY = f"""
    COPY (
        {LIBRARY_FOLDERS}
        SELECT DISTINCT p.id AS ugreen_photo_id, f.prefix || p.file_name AS relative_path,
                        p.size AS byte_size, btrim(c.class) AS source_label
        FROM public.common_class_picture c
        JOIN public.picture p ON p.id = c.picture_id
        JOIN library_folders f ON f.id = p.folder_id
        WHERE c.class IS NOT NULL AND btrim(c.class) <> '' AND p.size > 0
          AND p.file_name NOT IN ('', '.', '..') AND strpos(p.file_name, '/') = 0
    ) TO STDOUT WITH (FORMAT CSV, HEADER true, ENCODING 'UTF8')
"""


def refresh(source, target, root, source_key, apply):
    source.set_session(readonly=True)
    with tempfile.TemporaryFile() as export:
        with source, source.cursor() as cursor:
            cursor.execute("SET LOCAL statement_timeout = '120s'")
            cursor.copy_expert(cursor.mogrify(SOURCE_COPY, {"root": root}).decode("utf-8"), export)
        export.seek(0)
        return import_categories(target, export, source_key, apply)


def railway_url(env_file):
    if env_file is None:
        return os.environ["DATABASE_URL"]
    for line in env_file.read_text(encoding="utf-8").splitlines():
        key, _, value = line.partition("=")
        if key.strip() == "RAILWAY_DATABASE_URL":
            return value.strip().strip('"').strip("'")
    raise RuntimeError("The Kindred environment file is missing RAILWAY_DATABASE_URL")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", required=True, help="Absolute NAS path recorded by UGREEN")
    parser.add_argument("--source-key", required=True, help="Kindred catalog key for that NAS library")
    parser.add_argument("--reader-passfile", type=Path, default=Path.home() / ".kindred-ugreen" / "reader.pgpass")
    parser.add_argument("--kindred-env", type=Path, help="Read RAILWAY_DATABASE_URL from the NAS deployment environment")
    parser.add_argument("--apply", action="store_true", help="Publish verified category assignments")
    options = parser.parse_args()
    root = options.source_root.rstrip("/")
    if not root.startswith("/"):
        parser.error("--source-root must be an absolute NAS library path below /")

    try:
        connect_source = dict(host="127.0.0.1", port=5434, dbname="photo2", user="kindred_ugreen_reader",
                              passfile=str(options.reader_passfile), connect_timeout=8)
        with closing(psycopg2.connect(**connect_source)) as source, \
             closing(psycopg2.connect(railway_url(options.kindred_env), connect_timeout=8)) as target:
            summary = refresh(source, target, root, options.source_key, options.apply)
        print(json.dumps(summary))
    except RuntimeError as error:
        print(error)
        return 1
    except (KeyError, psycopg2.Error, OSError) as error:
        print(f"UGREEN live category sync failed ({type(error).__name__})")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
