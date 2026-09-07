"""Flickr video derivatives; durable originals are never transcoded in place."""
from __future__ import annotations
import asyncio
import json
import math
import os
from pathlib import Path
import subprocess
import tempfile

VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".m4p", ".avi", ".wmv",
                    ".mpeg", ".mpg", ".3gp", ".m2ts", ".ogg", ".ogv", ".mkv"}

PART_SECONDS = 540  # Nine minutes leaves headroom below Flickr's playback cutoff.
MAX_BYTES = 950_000_000


def probe(source: Path) -> dict:
    result = subprocess.run(['ffprobe', '-v', 'error', '-show_entries',
        'format=duration,size:stream=codec_name,codec_type', '-of', 'json', str(source)],
        check=True, capture_output=True, text=True, timeout=120)
    data = json.loads(result.stdout)
    duration = float(data['format']['duration'])
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError('Video has no usable duration')
    video = next(s for s in data['streams'] if s['codec_type'] == 'video')
    return {'duration': duration, 'size': source.stat().st_size, 'codec': video['codec_name']}


def part_plan(duration: float) -> list[tuple[float, float]]:
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError('Video duration must be finite and positive')
    return [(float(start), min(PART_SECONDS, duration - start))
            for start in range(0, math.ceil(duration), PART_SECONDS)]


def save(path: Path, value: dict):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(value, stream, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(path)
        sync_directory(path.parent)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def sync_directory(directory):
    fd = os.open(directory, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def convert(source: Path, destination: Path, start: float, duration: float):
    temporary = destination.with_suffix('.pending.mp4')
    temporary.unlink(missing_ok=True)
    # Bounded video bitrate keeps even a nine-minute part well under 1 GB.
    # Two CPU threads avoid starving the NAS photo indexer and other services.
    command = ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
        '-ss', str(start), '-i', str(source), '-t', str(duration),
        '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '0',
        '-vf', "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-maxrate', '10M',
        '-bufsize', '20M', '-threads', '2', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', str(temporary)]
    try:
        subprocess.run(command, check=True, timeout=86400)
        info = probe(temporary)
        if info['size'] > MAX_BYTES or info['duration'] >= 600:
            raise ValueError('Converted part exceeds Flickr size or playback limits')
        if abs(info['duration'] - duration) > 2:
            raise ValueError('Converted part duration differs from its source segment')
        with temporary.open('rb') as output:
            os.fsync(output.fileno())
        temporary.replace(destination)
        sync_directory(destination.parent)
    finally:
        temporary.unlink(missing_ok=True)


# Queue and receipts live alongside the archive, shared by API and both workers.
import contextlib
import fcntl
import time
import uuid


def queue_root():
    return Path(os.environ['PHOTO_STORAGE_ROOT']) / '.video-mirrors'


@contextlib.contextmanager
def locked(directory, blocking=True):
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / 'lock').open('a+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | (0 if blocking else fcntl.LOCK_NB))
        yield


def enqueue(photo_id, provider_key, checksum, title, description, privacy,
            taken_at_unix=None, latitude=None, longitude=None):
    """Persist intent only: no probing, conversion, or network on the importer."""
    directory = queue_root() / str(uuid.UUID(photo_id))
    path = directory / 'manifest.json'
    if path.exists():
        if json.loads(path.read_text())['sha256'] != checksum:
            raise ValueError('Video queue source checksum changed')
        return
    with locked(directory):
        path = directory / 'manifest.json'
        if path.exists():
            existing = json.loads(path.read_text())
            if existing['sha256'] != checksum:
                raise ValueError('Video queue source checksum changed')
            return
        save(path, dict(version=1, photo_id=photo_id, provider_key=provider_key,
                        sha256=checksum, title=title, description=description,
                        privacy=privacy, taken_at_unix=taken_at_unix,
                        latitude=latitude, longitude=longitude,
                        parts=[], complete=False, state='queued'))


def validate_part(path, expected_duration=None):
    info = probe(path)
    if info['size'] > MAX_BYTES or info['duration'] >= 600:
        raise ValueError('Video exceeds Flickr size or playback limits')
    if expected_duration is not None and abs(info['duration'] - expected_duration) > 2:
        raise ValueError('Video duration differs from planned segment')
    return info


def prepare(directory, manifest):
    from storage import LocalStorageProvider
    from hashlib import sha256
    source = LocalStorageProvider(os.environ['PHOTO_STORAGE_ROOT']).resolve_local_path(manifest['provider_key'])
    if source is None:
        raise FileNotFoundError(manifest['provider_key'])
    # Verify content once per preparation attempt, including after a restart.
    digest = sha256()
    with source.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    if digest.hexdigest() != manifest['sha256']:
        raise ValueError('NAS original checksum changed')
    info = probe(source)  # Inspect original size AND duration before conversion.
    if not manifest['parts']:
        manifest['source_info'] = info
        manifest['parts'] = [dict(number=i, start=start, duration=duration, state='pending')
                             for i, (start, duration) in enumerate(part_plan(info['duration']), 1)]
        save(directory / 'manifest.json', manifest)
    for part in manifest['parts']:
        if part.get('flickr_id'):
            continue
        destination = directory / f"part-{part['number']:03d}.mp4"
        if destination.exists():
            try:
                validate_part(destination, part['duration'])
            except (ValueError, subprocess.SubprocessError, KeyError, StopIteration):
                destination.unlink()
        if not destination.exists():
            convert(source, destination, part['start'], part['duration'])
        part['bytes'] = validate_part(destination, part['duration'])['size']
        part['state'] = 'ready'
        save(directory / 'manifest.json', manifest)
    manifest['state'] = 'ready'
    save(directory / 'manifest.json', manifest)


async def upload(directory, manifest, main):
    creds = main.get_flickr_credentials()
    if not creds:
        raise RuntimeError('Flickr OAuth is not configured')
    owner = creds.get('user_id')
    if not owner:
        raise RuntimeError('Flickr destination account ID is required')
    if manifest.get('owner_id', owner) != owner:
        raise ValueError('Flickr account changed; refusing to mix destination accounts')
    manifest['owner_id'] = owner
    path = directory / 'manifest.json'
    for part in manifest['parts']:
        if not part.get('flickr_id'):
            if part['state'] in ('uploading', 'uncertain'):
                manifest['state'] = 'needs_reconciliation'
                save(path, manifest)
                return
            destination = directory / f"part-{part['number']:03d}.mp4"
            try:
                validate_part(destination, part['duration'])
            except Exception:
                manifest['state'] = 'queued'
                raise
            part['state'] = 'uploading'
            save(path, manifest)  # A crash from here is ambiguous; never blindly reupload.
            number, count = part['number'], len(manifest['parts'])
            try:
                part['flickr_id'] = await main._upload_to_flickr(
                    str(destination), destination.name,
                    f"{manifest['title']} — Part {number} of {count}",
                    f"{manifest['description']}\n\nKindred {manifest['photo_id']}, part {number}/{count}; "
                    f"seconds {part['start']:.3f}–{part['start'] + part['duration']:.3f}. Full original on NAS.",
                    creds, privacy=manifest['privacy'])
            except Exception:
                part['state'] = 'uncertain'
                manifest['state'] = 'needs_reconciliation'
                save(path, manifest)
                raise
            part['state'] = 'uploaded'
            save(path, manifest)  # Receipt survives metadata/album failures.
        if not part.get('metadata_done'):
            if manifest.get('taken_at_unix'):
                await main._flickr_set_dates(part['flickr_id'], manifest['taken_at_unix'], creds)
            if manifest.get('latitude') is not None and manifest.get('longitude') is not None:
                await main._flickr_set_location(part['flickr_id'], manifest['latitude'], manifest['longitude'], creds)
            part['metadata_done'] = True
            save(path, manifest)
    # Synchronize all numbered parts into each existing album; membership still
    # references the one immutable Kindred original.
    albums = main.db_query('SELECT a.* FROM albums a JOIN album_photos ap ON ap.album_id=a.id WHERE ap.photo_id=%s',
                           (manifest['photo_id'],))
    originals = main.db_query('SELECT original_filename FROM photos WHERE id=%s', (manifest['photo_id'],))
    filename = originals[0]['original_filename'] if originals else Path(manifest['provider_key']).name
    for album in albums:
        for part in manifest['parts']:
            result = await main._add_photo_to_album_everywhere(
                album, manifest['photo_id'], part['flickr_id'], filename, creds)
            if not result['flickr_linked']:
                raise RuntimeError('Video album synchronization failed')
    main._record_flickr_copy(manifest['photo_id'], manifest['parts'][0]['flickr_id'], owner)
    main.db_query('UPDATE upload_sessions SET flickr_photo_id=%s, updated_at=now() WHERE kindred_photo_id=%s',
                  (manifest['parts'][0]['flickr_id'], manifest['photo_id']), fetch=False)
    manifest['complete'] = True
    manifest['state'] = 'complete'
    save(path, manifest)
    for part in manifest['parts']:
        (directory / f"part-{part['number']:03d}.mp4").unlink(missing_ok=True)


async def run_pass(mode, main=None):
    for path in sorted(queue_root().glob('*/manifest.json')):
        try:
            with locked(path.parent, blocking=False):
                manifest = json.loads(path.read_text())
                if manifest['complete'] or manifest.get('retry_at', 0) > time.time():
                    continue
                try:
                    state = manifest['state']
                    if mode == 'convert' and state == 'queued':
                        prepare(path.parent, manifest)
                    elif mode == 'upload' and state == 'ready':
                        await upload(path.parent, manifest, main)
                    else:
                        continue
                    manifest.pop('error', None)
                    manifest.pop('retry_at', None)
                except Exception as exc:
                    manifest['error'] = f'{type(exc).__name__}: {exc}'[:1000]
                    manifest['retry_at'] = time.time() + 300
                    print(f'[video-{mode}] {path.parent.name}: {exc}', flush=True)
                save(path, manifest)
        except BlockingIOError:
            continue


def reconcile_part(photo_id, number, flickr_id=None, confirmed_absent=False):
    """Operator recovery after checking Flickr for the unique part description."""
    if bool(flickr_id) == bool(confirmed_absent):
        raise ValueError('Supply a verified Flickr ID or explicitly confirm absence')
    directory = queue_root() / str(uuid.UUID(photo_id))
    with locked(directory):
        path = directory / 'manifest.json'
        manifest = json.loads(path.read_text())
        part = next(p for p in manifest['parts'] if p['number'] == number)
        if part['state'] not in ('uploading', 'uncertain'):
            raise ValueError('Only an ambiguous upload can be reconciled')
        if flickr_id:
            if not flickr_id.isdigit():
                raise ValueError('Flickr ID must be numeric')
            part['flickr_id'] = flickr_id
            part['state'] = 'uploaded'
        else:
            part['state'] = 'ready'
        part['reconciled_at'] = time.time()
        manifest['state'] = 'ready'
        manifest.pop('retry_at', None)
        manifest.pop('error', None)
        save(path, manifest)


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Independent durable video worker')
    parser.add_argument('mode', choices=('convert', 'upload'))
    parser.add_argument('--once', action='store_true')
    args = parser.parse_args()
    api = None
    if args.mode == 'upload':
        import main as api
    while True:
        asyncio.run(run_pass(args.mode, api))
        if args.once:
            break
        time.sleep(15)
