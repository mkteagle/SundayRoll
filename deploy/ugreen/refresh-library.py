#!/usr/bin/env python3
"""Run the independent NAS discovery, thumbnail, and recent Flickr jobs."""

import argparse
import os
from pathlib import Path
import subprocess
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('job', choices=('discover', 'previews', 'flickr'))
    parser.add_argument('--runtime', type=Path, required=True)
    parser.add_argument('--library', type=Path, required=True)
    parser.add_argument('--flickr-since')
    parser.add_argument('--flickr-registered-since')
    args = parser.parse_args()

    backend = Path(__file__).resolve().parents[2] / 'backend'
    sys.path.insert(0, str(backend))
    from sync_ugreen_categories import railway_url

    data = args.runtime / 'data'
    status = data / 'backend'
    environment = dict(os.environ, DATABASE_URL=railway_url(args.runtime / '.env.railway'),
                       PHOTO_LIBRARY_ROOT=str(args.library), PHOTO_STORAGE_ROOT=str(data / 'photos' / 'originals'),
                       KINDRED_THUMBNAIL_ROOT=str(status / 'thumbnails'))
    if args.job == 'discover':
        script = 'discover_nas_library.py'
        options = [str(args.library), '--incremental', '--checkpoint-source', '/data/library',
                   '--status', str(status / 'nas-discovery-status.json')]
    elif args.job == 'previews':
        script = 'prepare_nas_previews.py'
        options = ['--managed-days', '7']
    else:
        if not args.flickr_since:
            parser.error('--flickr-since is required for recent NAS backup')
        for line in (args.runtime / '.env').read_text().splitlines():
            key, _, value = line.partition('=')
            if key in {'FLICKR_API_KEY', 'FLICKR_SECRET', 'KINDRED_HOUSEHOLD_FLICKR_USER_ID'}:
                environment[key] = value.strip().strip('"').strip("'")
        script = 'flickr_nas_backup.py'
        options = ['--apply', '--new-since', args.flickr_since,
                   '--status', str(status / 'worker-status' / 'flickr-recent-backup-status.json'),
                   '--comparison', str(status / 'worker-status' / 'flickr-match-status.json'),
                   '--checkpoint', str(Path.home() / '.kindred-library' / 'flickr' / 'backup.sqlite')]
        if args.flickr_registered_since:
            options += ['--registered-since', args.flickr_registered_since]
    return subprocess.call([sys.executable, '-u', str(backend / script), *options], env=environment)


if __name__ == '__main__':
    raise SystemExit(main())
