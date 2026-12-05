"""Export category assignments from a UGREEN custom PostgreSQL archive as gzip CSV."""

import argparse
from collections import defaultdict
import csv
import gzip
import io
import re
import subprocess
import sys


COPY_ESCAPE = re.compile(rb"\\([0-7]{1,3}|x[0-9a-fA-F]{1,2}|.)")
COPY_CONTROLS = {b"b": 8, b"f": 12, b"n": 10, b"r": 13, b"t": 9, b"v": 11}


def decode_field(field):
    if field == rb"\N":
        return None
    if b"\\" not in field:
        return field.decode("utf-8")

    def unescape(match):
        value = match[1]
        if value.startswith(b"x") and len(value) > 1:
            return bytes([int(value[1:], 16)])
        if value.isdigit() and value[0] in b"01234567":
            return bytes([int(value, 8) & 255])
        return bytes([COPY_CONTROLS.get(value, value[0])])

    return COPY_ESCAPE.sub(unescape, field).decode("utf-8")


def archive_rows(archive, table, fields):
    command = ["pg_restore", "--exit-on-error", "--data-only", "--schema=public",
               "--table=" + table, "--file=-", archive]
    prefix = f"COPY public.{table} (".encode()
    with subprocess.Popen(command, stdout=subprocess.PIPE) as process, process.stdout as stream:
        columns = None
        for line in stream:
            if line.startswith(prefix):
                names = line[len(prefix):].split(b") FROM stdin;", 1)[0].decode().split(", ")
                columns = [names.index(field) for field in fields]
                break
        if columns is None:
            raise RuntimeError(f"No COPY data found for UGREEN table {table}")
        for line in stream:
            if line == b"\\.\n":
                break
            values = line.rstrip(b"\n").split(b"\t")
            yield tuple(decode_field(values[column]) for column in columns)
        else:
            raise RuntimeError(f"COPY data for UGREEN table {table} ended early")
        for _ in stream:
            pass
        if process.wait():
            raise RuntimeError(f"Could not export UGREEN table {table}")


def export_categories(archive, root, output):
    print("Reading UGREEN category assignments.", file=sys.stderr, flush=True)
    categories = defaultdict(set)
    for photo_id, label in archive_rows(archive, "common_class_picture", ("picture_id", "class")):
        if photo_id and label and label.strip():
            categories[photo_id].add(label.strip())
    if not categories:
        raise RuntimeError("The archive has no UGREEN category assignments")

    folders = {}
    for folder_id, path in archive_rows(archive, "folder", ("id", "path")):
        path = (path or "").rstrip("/")
        if path == root:
            folders[folder_id] = ""
        elif path.startswith(root + "/"):
            relative = path[len(root) + 1:]
            if all(part not in ("", ".", "..") for part in relative.split("/")):
                folders[folder_id] = relative + "/"
    if not folders:
        raise RuntimeError("The selected NAS library root is absent from the archive")

    writer = csv.writer(output, lineterminator="\r\n")
    writer.writerow(("ugreen_photo_id", "relative_path", "byte_size", "source_label"))
    print("Matching labels to archived photo paths and file sizes.", file=sys.stderr, flush=True)
    photos = links = 0
    for photo_id, folder_id, name, byte_size in archive_rows(
        archive, "picture", ("id", "folder_id", "file_name", "size")
    ):
        if photo_id not in categories or folder_id not in folders:
            continue
        if not name or name in (".", "..") or "/" in name or not byte_size or int(byte_size) <= 0:
            continue
        photos += 1
        for label in sorted(categories[photo_id]):
            writer.writerow((photo_id, folders[folder_id] + name, byte_size, label))
            links += 1
    if not photos:
        raise RuntimeError("No categorized photos with valid paths were found in the library")
    print(f"Exported {links:,} category links for {photos:,} NAS photos.", file=sys.stderr, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive")
    parser.add_argument("--root", required=True)
    options = parser.parse_args()
    root = options.root.rstrip("/")
    if not root.startswith("/"):
        parser.error("--root must be an absolute NAS library path below /")
    try:
        with gzip.GzipFile(fileobj=sys.stdout.buffer, mode="wb", compresslevel=4) as compressed:
            with io.TextIOWrapper(compressed, encoding="utf-8", newline="") as output:
                export_categories(options.archive, root, output)
    except (OSError, RuntimeError, ValueError) as error:
        print(f"UGREEN export failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
