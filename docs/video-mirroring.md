# Durable video originals and asynchronous Flickr derivatives

New videos are stored byte-for-byte at `PHOTO_STORAGE_ROOT/videos/<prefix>/<UUID>/original.<ext>`.
The Kindred UUID remains the catalog identity and album membership key. Photos keep their existing
layout. The original limit is separate from Flickr's limit: 64 GiB by default, configurable with
`VIDEO_ORIGINAL_MAX_BYTES`. Large transfers should use the resumable API or a direct NAS connection;
reverse proxy and tunnel request limits still apply.

Ordinary, batch, resumable, staged-import, and recovery paths persist video mirror intent without
running ffprobe, FFmpeg, or Flickr requests inline. The legacy Python bulk uploader sends videos
through the ordinary NAS endpoint. Desktop upload responses can now contain a Kindred ID and no
Flickr ID; its local checkpoint retains both identities independently. A completed upload session
means the original is safely stored. `flickr_status: pending` means the remote derivative set is
still incomplete. Existing browser upload UI remains photo-only.

## Queue and receipts

`PHOTO_STORAGE_ROOT/.video-mirrors/<UUID>/manifest.json` is the durable queue record. Keep this tree
in NAS backups: the manifest holds the source checksum, immutable destination account once uploads
start, privacy, metadata, planned durations, numbered parts, per-part Flickr receipts, retry time,
and completion state. Atomic replacement, file/directory fsync, and flock coordinate shared workers.
Producers can enqueue an existing job while its worker holds the lock; no conversion wait is imposed
on the importer. Two independent worker processes handle conversion and upload. Only one process
may work on a particular video at a time; busy videos do not prevent scanning other jobs.

Conversion verifies the archived SHA-256 and probes original duration and bytes before planning.
Every output is a numbered H.264/AAC MP4 of at most nine minutes, limited to 1080p and 10 Mbps
video bitrate, with two encoder threads. Outputs must be at most 950,000,000 bytes, strictly below
600 seconds, and within two seconds of the planned duration. Preflight runs again immediately
before uploading, including inside the shared Flickr upload function. Originals are never converted
in place. Corrupt or missing derivatives can be regenerated. Confirmed receipts are never reuploaded.

The five reported durations produce **3, 6, 10, 2, and 2** parts respectively. These settings assume
Flickr Pro: [Flickr's requirements](https://www.flickrhelp.com/hc/en-us/articles/4404079649300-Flickr-upload-requirements)
allow 1 GB per video and ten-minute Pro playback; free accounts only play three minutes.

Only after all parts have receipts and metadata/album synchronization succeeds is the aggregate
Flickr copy marked available. The existing single-copy catalog uses the first part as its link;
the authenticated `GET /photos/<Kindred UUID>/video-mirror` endpoint exposes all part IDs and status.
All parts are added to albums present when mirroring finishes, and later album additions also
include the completed derivative set. Import checkpoints keep the original UUID and gain the primary
Flickr receipt when recovery next runs. Resumable session receipts are updated by the uploader.

A Flickr timeout or a crash after upload intent is ambiguous: the server may have accepted the part.
Such a job enters `needs_reconciliation`, leaving other jobs runnable. Check the saved destination
account for the description containing the Kindred UUID and part number, then run either:

```sh
python reconcile_video_part.py UUID PART --verified-flickr-id FLICKR_ID
# Only after confirming that the part is absent from that account:
python reconcile_video_part.py UUID PART --confirmed-absent
```

These are explicit operator assertions, not automatic verification of the supplied ID. Metadata,
conversion, or credential failures retry after five minutes. Reconciliation preserves earlier receipts.

## Deployment and migration (not performed by this change)

Both Compose templates define optional `video-converter` and `video-uploader` services in the
`video` profile. Rebuild the API image containing FFmpeg and these modules before enabling them.
With the approved release's rendered Compose file and runtime env file, start the two services
using `--profile video up -d --no-build video-converter video-uploader`. They share the archive mount
and the existing household Flickr credentials. The ordinary release deploy script does not yet
manage this optional profile: explicitly stop/update these workers when replacing or rolling back
an enabled release, so they always use the same revision as the API. No production deployment was
performed while developing this change.

For local operational checks, workers also support one pass:

```sh
python video_mirror.py convert --once
python video_mirror.py upload --once
```

Legacy originals are not moved automatically. Stop import/storage writers before the approved
migration, snapshot the archive/catalog, and run `python migrate_video_originals.py` to inspect its
dry-run list. `--apply` creates a same-filesystem hard link under `videos`, fsyncs that directory,
then atomically replaces the legacy name with a relative compatibility symlink. Catalog provider
keys, album symlinks, checkpoint UUIDs, and queued source keys remain usable throughout. No database
rewrite is needed. An interruption before replacement leaves two names for the same inode; rerunning
finishes the operation. Conflicting destination inodes fail closed. Do not remove compatibility
symlinks until every legacy reference has been migrated and verified. No production migration ran.

## Optional private YouTube mirror

This change makes no YouTube requests. Before implementing uploads, confirm the destination Google
account **and channel ID**, including any Brand Account selection. A Google Cloud project with
YouTube Data API enabled, OAuth consent/client credentials and securely stored refresh token are
needed; use the minimum `youtube.upload` scope and explicitly set `privacyStatus=private` on every
insertion. Store resumable upload session URLs, channel ID, video ID and processing status separately
from Flickr receipts. Confirm channel eligibility for long videos before dispatching. API upload
quotas and unverified-project restrictions should be checked during setup.

[Google's API overview](https://developers.google.com/youtube/v3/getting-started) describes account,
project and OAuth requirements. [Video resource documentation](https://developers.google.com/youtube/v3/docs/videos)
explains private restrictions for unverified projects and processing status. YouTube would be a
viewing copy, not the archive; retain full original bytes on the NAS. Account confirmation remains
required before any YouTube upload.

## Validation

`PYTHONPATH=backend python -m unittest discover -s backend/tests -q`: 59 passing tests, including
real FFmpeg conversion, multi-part resume, uncertain network response, destination mismatch, archive
integrity, legacy path/album compatibility, all API queue entry points and bounded bulk transfer.
`python -m unittest discover -s deploy/ugreen/tests -q`: four passing tests.
Python compilation and whitespace checks pass. Flickr and PostgreSQL orchestration is mocked; no
live provider integration or NAS-container test was run. Cargo is unavailable on this host, so the
small desktop Rust receipt/schema adjustment still requires compilation before release.
