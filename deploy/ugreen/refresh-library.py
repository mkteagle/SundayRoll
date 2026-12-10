#!/usr/bin/env python3
"""Run the independent NAS discovery, thumbnail, and Flickr backup jobs."""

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
    cutoff = parser.add_mutually_exclusive_group()
    cutoff.add_argument('--flickr-since')
    cutoff.add_argument('--flickr-exclude-recent-since')
    parser.add_argument('--flickr-registered-since')
    parser.add_argument('--flickr-source-folder', action='append', default=[])
    parser.add_argument('--flickr-before-matching', action='store_true')
    args = parser.parse_args()
    if args.job == 'flickr':
        if (args.flickr_before_matching or args.flickr_exclude_recent_since) and not args.flickr_source_folder:
            parser.error('--flickr-before-matching and --flickr-exclude-recent-since require --flickr-source-folder')
        if not (args.flickr_since or args.flickr_source_folder):
            parser.error('Flickr backup requires --flickr-since or --flickr-source-folder')
        if args.flickr_registered_since and not (args.flickr_since or args.flickr_exclude_recent_since):
            parser.error('--flickr-registered-since requires a recent cutoff')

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
        for line in (args.runtime / '.env').read_text().splitlines():
            key, _, value = line.partition('=')
            if key in {'FLICKR_API_KEY', 'FLICKR_SECRET', 'KINDRED_HOUSEHOLD_FLICKR_USER_ID'}:
                environment[key] = value.strip().strip('"').strip("'")
        script = 'flickr_nas_backup.py'
        scoped = bool(args.flickr_source_folder)
        status_name = 'flickr-scoped-backup-status.json' if scoped else 'flickr-recent-backup-status.json'
        checkpoint = 'backup-scoped.sqlite' if scoped else 'backup.sqlite'
        options = ['--apply',
                   '--status', str(status / 'worker-status' / status_name),
                   '--comparison', str(status / 'worker-status' / 'flickr-match-status.json'),
                   '--checkpoint', str(Path.home() / '.kindred-library' / 'flickr' / checkpoint)]
        if args.flickr_before_matching:
            options += ['--before-matching']
        for folder in args.flickr_source_folder:
            options += ['--source-folder', folder]
        if args.flickr_since:
            options += ['--new-since', args.flickr_since]
        if args.flickr_exclude_recent_since:
            options += ['--exclude-recent-since', args.flickr_exclude_recent_since]
        if args.flickr_registered_since:
            options += ['--registered-since', args.flickr_registered_since]
    return subprocess.call([sys.executable, '-u', str(backend / script), *options], env=environment)


if __name__ == '__main__':
    raise SystemExit(main())
