"""Bounded retries for database operations, never remote uploads or whole files."""
import asyncio


class DatabaseUnavailable(RuntimeError):
    pass


def transient(exc):
    # Avoid importing the API/psycopg stack in scan-only tools and unit tests.
    if not any(cls.__module__.split('.')[0] in ('psycopg2', 'psycopg')
               for cls in type(exc).__mro__):
        return False
    code = getattr(exc, 'pgcode', None) or getattr(exc, 'sqlstate', None)
    if code:
        return code.startswith('08') or code in ('57P01', '57P02', '57P03', '53300')
    text = str(exc).lower()
    # Driver connection failures often have no SQLSTATE. Do not retry bad
    # credentials, missing databases, SQL errors or arbitrary OperationalErrors.
    return any(fragment in text for fragment in (
        'connection refused', 'connection timed out', 'timeout expired',
        'server closed the connection', 'connection already closed',
        'connection not open', 'could not connect to server',
        'database system is not yet accepting connections',
        'consistent recovery state has not been yet reached',
        'database system is starting up', 'database system is in recovery',
        'database system is shutting down', 'terminating connection due to administrator command',
        'connection to server was lost', 'ssl connection has been closed unexpectedly',
    ))


async def call(operation, label='database operation', delays=(5, 10, 20, 40, 60)):
    for attempt in range(len(delays) + 1):
        try:
            return operation()
        except Exception as exc:
            if not transient(exc):
                raise
            if attempt == len(delays):
                raise DatabaseUnavailable(f'{label}: database unavailable after {attempt + 1} attempts') from exc
            delay = delays[attempt]
            print(f'[database] {label}: unavailable; retry {attempt + 1} in {delay}s', flush=True)
            await asyncio.sleep(delay)


def flickr_result_path(photo_id):
    from hashlib import sha256
    import os
    from pathlib import Path
    root = Path(os.environ.get('KINDRED_WORKER_DATA', '/app/data')) / 'import-flickr-results'
    return root / (sha256(str(photo_id).encode()).hexdigest() + '.json')


def recorded_flickr_result(photo_id, owner_id):
    import json
    path = flickr_result_path(photo_id)
    if not path.exists():
        return None
    data = json.loads(path.read_text())
    if (data.get('photo_id') != str(photo_id) or data.get('owner_id') != owner_id
            or not isinstance(data.get('flickr_id'), str) or not data['flickr_id']):
        raise ValueError('Saved Flickr upload result does not match this photo/account')
    return data['flickr_id']


def save_flickr_result(photo_id, flickr_id, owner_id):
    # Save acceptance before trying PostgreSQL. The next importer pass can finish
    # the catalog write using this ID instead of uploading the source again.
    from import_checkpoint import atomic_write
    path = flickr_result_path(photo_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    previous = recorded_flickr_result(photo_id, owner_id)
    if previous and previous != flickr_id:
        raise ValueError('Conflicting saved Flickr upload result')
    atomic_write(path, {'photo_id': str(photo_id), 'flickr_id': flickr_id, 'owner_id': owner_id})
