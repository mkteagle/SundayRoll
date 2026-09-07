"""Relocate legacy videos within the NAS root, preserving old catalog/album paths.

Dry run by default. Run only with import/storage writers stopped. The same-volume
hard link protects the original until the old name is atomically replaced with a
relative compatibility symlink. A crash at any step is safe to rerun.
"""
from pathlib import Path
import argparse
import os
import uuid
from video_mirror import VIDEO_EXTENSIONS, sync_directory


def migrate_one(root, source, apply=False):
    root, source = Path(root).resolve(), Path(source).parent.resolve() / Path(source).name
    key = source.relative_to(root)
    if len(key.parts) != 3 or key.parts[0] != key.parts[1][:2]:
        raise ValueError('Not a legacy managed original')
    uuid.UUID(key.parts[1])
    if source.suffix.lower() not in VIDEO_EXTENSIONS or not source.name.startswith('original.'):
        raise ValueError('Not a managed video')
    destination = root / 'videos' / key
    if source.is_symlink():
        if source.resolve() != destination.resolve() or not destination.is_file():
            raise ValueError('Unexpected legacy symlink')
        return destination
    if destination.exists() and not os.path.samefile(source, destination):
        raise ValueError('Destination exists with a different inode; refusing overwrite')
    if apply:
        destination.parent.mkdir(parents=True, exist_ok=True)
        if not destination.exists():
            os.link(source, destination)  # Fails safely across filesystems.
            sync_directory(destination.parent)
        temporary = source.with_name('.video-migration-' + uuid.uuid4().hex)
        try:
            temporary.symlink_to(os.path.relpath(destination, source.parent))
            os.replace(temporary, source)
            sync_directory(source.parent)
        finally:
            temporary.unlink(missing_ok=True)
    return destination


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    root = Path(os.environ['PHOTO_STORAGE_ROOT']).resolve()
    for source in sorted(root.glob('*/*/original.*')):
        if source.suffix.lower() in VIDEO_EXTENSIONS:
            print(f'{source} -> {migrate_one(root, source, args.apply)}')
