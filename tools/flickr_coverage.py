#!/usr/bin/env python3
"""Compare Flickr's metadata inventory with existing NAS copy receipts."""
from __future__ import annotations

import argparse
import asyncio
import collections
from contextlib import closing
import datetime as dt
import json
import os
from pathlib import Path
import re
import sys
import time

import psycopg2

TAG = re.compile(r'^kindred:backup=([0-9a-f]{32})$', re.IGNORECASE)


def load_catalog(dsn, cutoff):
    with closing(psycopg2.connect(dsn, connect_timeout=8)) as connection:
        connection.set_session(readonly=True, isolation_level='REPEATABLE READ')
        with connection, connection.cursor() as cursor:
            cursor.execute("SET LOCAL statement_timeout = '20s'")
            cursor.execute("""
                SELECT c.photo_id::text, c.provider_key, c.provider_owner_id, c.status,
                       EXISTS (SELECT 1 FROM photo_copies n WHERE n.photo_id=c.photo_id
                               AND n.provider='nas' AND n.status='available')
                FROM photo_copies c
                WHERE c.provider='flickr' AND c.provider_key IS NOT NULL
                  AND (c.last_synced_at IS NULL OR c.last_synced_at <= to_timestamp(%s))
            """, (cutoff,))
            links = cursor.fetchall()
            cursor.execute("""
                SELECT p.id::text, p.legacy_photo_id,
                       EXISTS (SELECT 1 FROM photo_copies n WHERE n.photo_id=p.id
                               AND n.provider='nas' AND n.status='available')
                FROM photos p WHERE p.legacy_photo_id IS NOT NULL
            """)
            return links, cursor.fetchall()


def reconcile(items, links, legacy, owner):
    catalog_links = {photo: remote for photo, remote, _, _, _ in links}
    catalog_remotes = {remote for _, remote, account, status, _ in links
                       if status == 'available' and account in (owner, None)}
    legacy_remotes = {remote for _, remote, _ in legacy}
    nas_links = {remote: photo for photo, remote, account, status, nas in links
                 if nas and status == 'available' and account in (owner, None)}
    conflicts = sorted(remote for _, remote, account, status, nas in links
                       if nas and status == 'available' and account not in (owner, None))
    nas_legacy = {remote: photo for photo, remote, nas in legacy if nas}
    tags = collections.defaultdict(set)
    for remote, item in items.items():
        for tag in item['machine_tags'].split():
            match = TAG.fullmatch(tag)
            if match:
                tags[match[1].lower()].add(remote)
    photo_key = {photo.replace('-', '').lower(): remote for photo, remote in catalog_links.items()}
    tag_only = {photo: sorted(remotes) for photo, remotes in tags.items() if photo not in photo_key}
    tag_conflicts = {photo: sorted(remotes) for photo, remotes in tags.items()
                     if len(remotes) > 1 or photo in photo_key and photo_key[photo] not in remotes}
    return {
        'nas_receipts_seen': sorted(nas_links.keys() & items.keys()),
        'nas_receipts_not_seen': {remote: nas_links[remote] for remote in sorted(nas_links.keys() - items.keys())},
        'nas_legacy_ids_seen_without_usable_receipt': sorted((nas_legacy.keys() & items.keys()) - nas_links.keys()),
        'nas_receipts_for_another_owner': conflicts,
        'flickr_ids_with_no_catalog_receipt_or_legacy_id': sorted(items.keys() - catalog_remotes - legacy_remotes),
        'backup_tags_without_catalog_receipt': tag_only,
        'conflicting_backup_tags': tag_conflicts,
    }


async def inventory(main, credentials, cutoff, pace):
    owner = credentials['user_id']

    async def read(method, **options):
        return await asyncio.wait_for(main.flickr_api(
            {'method': method, **options}, credentials), timeout=65)

    main._flickr_pacer.share = min(0.50, 1 / pace)
    identity = await read('flickr.test.login')
    if identity['user']['id'] != owner:
        raise RuntimeError('Flickr account verification failed')
    album_list = await read('flickr.photosets.getList', user_id=owner, page=1, per_page=500)
    sets = album_list['photosets']
    albums = []
    for page in range(1, max(1, int(sets['pages'])) + 1):
        body = sets if page == 1 else (await read('flickr.photosets.getList', user_id=owner, page=page, per_page=500))['photosets']
        albums.extend({key: row.get(key) for key in ('id', 'title', 'photos', 'videos')} for row in body.get('photoset', []))

    items = {}
    total = None
    pages = None
    warnings = []
    page = 1
    while pages is None or page <= pages:
        data = await read('flickr.people.getPhotos', user_id=owner, page=page, per_page=500,
                          content_types='0,1,2,3', safe_search=3, max_upload_date=cutoff,
                          extras='media,date_upload,date_taken,original_format,tags,machine_tags')
        batch = data['photos']
        if total is None:
            total = int(batch['total'])
            pages = max(1, int(batch['pages']))
        if int(batch['total']) != total:
            warnings.append('inventory total changed')
        if int(batch['page']) != page:
            raise RuntimeError('Flickr returned an unexpected page')
        for row in batch['photo']:
            flickr_id = str(row['id'])
            if row['owner'] != owner:
                raise RuntimeError('Flickr returned an item from a different account')
            if flickr_id in items:
                warnings.append('repeated Flickr ID')
            items[flickr_id] = {key: row.get(key, '') or '' for key in (
                'media', 'dateupload', 'datetaken', 'originalformat', 'tags', 'machine_tags',
            )}
        if page % 25 == 0 or page in (1, pages):
            print(f'Flickr metadata pages {page}/{pages}', flush=True)
        page += 1
    if len(items) != total:
        warnings.append('unique item count differs from the reported total')
    return items, albums, sorted(set(warnings))


def run(args):
    import main

    cutoff = int(time.time()) - 5 * 60
    creds = main.get_flickr_credentials()
    if not creds or not creds.get('verified'):
        raise RuntimeError('No verified household Flickr connection')
    links, legacy = load_catalog(os.environ['DATABASE_URL'], cutoff)
    items, albums, warnings = asyncio.run(inventory(main, creds, cutoff, args.pace))
    comparison = reconcile(items, links, legacy, creds['user_id'])
    summary = {
        'complete_for_cutoff': not warnings,
        'cutoff_utc': dt.datetime.fromtimestamp(cutoff, dt.timezone.utc).isoformat(),
        'flickr_items': len(items),
        'flickr_by_media': dict(collections.Counter(item['media'] for item in items.values())),
        'flickr_items_with_tags': sum(bool(item['tags']) for item in items.values()),
        'flickr_albums': len(albums),
        'nas_catalog_flickr_receipts': sum(
            bool(nas) and status == 'available' and owner in (None, creds['user_id'])
            for _, _, owner, status, nas in links),
        **{key: len(rows) for key, rows in comparison.items()},
        'warnings': warnings,
    }
    os.umask(0o077)
    with args.output.open('x') as output:
        json.dump({'summary': summary, 'comparison': comparison, 'albums': albums, 'flickr_items': items}, output)
    print(json.dumps(summary), flush=True)
    return 2 if warnings else 0


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--pace', type=float, default=2.0, help='Minimum seconds between Flickr requests')
    arguments = parser.parse_args()
    if arguments.pace < 2:
        parser.error('Use a minimum delay of two seconds')
    sys.exit(run(arguments))
