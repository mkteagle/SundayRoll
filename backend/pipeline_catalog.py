"""Catalog-backed Flickr coverage and the recorded steps of one NAS file."""
from flickr_backup_policy import IMAGE_FORMATS, IMAGE_MAX_BYTES, VIDEO_FORMATS, VIDEO_MAX_BYTES
from r2_thumbnails import key_for

# Existing receipts supersede the current direct-upload rules: some files were
# matched or backed up through a different path. A legacy ID or foreign receipt
# prevents the worker from uploading again, so it is a review, not a pending job.
FLICKR_STATE = r"""
    CASE
        WHEN %(owner)s IS NULL THEN 'disconnected'
        WHEN remote.status = 'available' AND remote.provider_key IS NOT NULL
             AND remote.provider_owner_id = %(owner)s THEN 'backed_up'
        WHEN remote.status = 'deleted' THEN 'excluded'
        WHEN p.legacy_photo_id IS NOT NULL OR remote.provider_key IS NOT NULL THEN 'review'
        WHEN CASE WHEN p.media_kind = 'video'
               THEN n.byte_size <= %(video_max)s AND ext.suffix = ANY(%(videos)s)
               ELSE n.byte_size <= %(image_max)s AND ext.suffix = ANY(%(images)s)
             END THEN 'pending'
        ELSE 'unsupported'
    END
"""

NAS_COPIES = r"""
    FROM photo_copies n
    JOIN photos p ON p.id = n.photo_id
    LEFT JOIN photo_copies remote ON remote.photo_id = n.photo_id AND remote.provider = 'flickr'
    CROSS JOIN LATERAL (
        SELECT lower(substring(coalesce(nullif(p.original_filename, ''), n.provider_key)
                              FROM '[^/]+(\.[^./]+)$')) AS suffix
    ) ext
"""

NAS_AVAILABLE = """
    n.provider = 'nas' AND n.status = 'available'
    AND n.provider_key IS NOT NULL AND n.byte_size > 0
"""


def parameters(owner):
    return dict(owner=owner, images=sorted(IMAGE_FORMATS), image_max=IMAGE_MAX_BYTES,
                videos=sorted(VIDEO_FORMATS), video_max=VIDEO_MAX_BYTES)


def flickr_coverage(query, owner):
    """One consistent snapshot. Pending excludes items that need reconciliation."""
    row, = query(f"""
        WITH coverage AS (SELECT {FLICKR_STATE} AS state {NAS_COPIES} WHERE {NAS_AVAILABLE})
        SELECT count(*) FILTER (WHERE state = 'backed_up') AS backed_up,
               count(*) FILTER (WHERE state = 'pending') AS pending,
               count(*) FILTER (WHERE state = 'review') AS needs_review,
               count(*) FILTER (WHERE state IN ('unsupported', 'excluded')) AS outside_queue,
               now() AS measured_at
        FROM coverage
    """, parameters(owner))
    remaining = row["pending"] + row["needs_review"]
    return {**row, "remaining": remaining, "total": row["backed_up"] + remaining}


def file_progress(query, photo_id, owner, bucket=None):
    values = dict(parameters(owner), photo_id=photo_id, object_key=key_for(photo_id), bucket=bucket)
    rows = query(f"""
        SELECT coalesce(nullif(p.original_filename, ''), nullif(p.title, ''), 'Untitled') AS filename,
               coalesce(source.created_at, p.created_at) AS registered_at,
               source.photo_id IS NOT NULL AS preview_tracked,
               source.preview_ready_at,
               source.preview_error IS NOT NULL AS preview_failed,
               r2job.due_at AS r2_due, r2job.attempts AS r2_attempts,
               EXISTS (
                   SELECT 1 FROM r2_thumbnail_objects object
                   WHERE object.object_key = %(object_key)s
                     AND (%(bucket)s IS NULL OR object.bucket = %(bucket)s)
               ) AS published,
               {FLICKR_STATE} AS flickr_state, remote.last_synced_at AS flickr_synced_at
        {NAS_COPIES}
        LEFT JOIN nas_source_files source ON source.photo_id = n.photo_id
        LEFT JOIN nas_photo_r2_jobs r2job ON r2job.photo_id = n.photo_id
        WHERE {NAS_AVAILABLE} AND n.photo_id = %(photo_id)s::uuid
    """, values)
    if not rows:
        return None
    row = rows[0]
    preview_at = row["preview_ready_at"]
    if preview_at:
        preview = "complete"
    elif row["preview_failed"]:
        preview = "failed"
    else:
        preview = "waiting" if row["preview_tracked"] else "untracked"

    if row["r2_due"]:
        thumbnail = "retry" if row["r2_attempts"] else "queued"
    elif row["published"]:
        thumbnail = "complete"
    else:
        thumbnail = "waiting" if row["preview_tracked"] else "untracked"
    return {
        "filename": row["filename"],
        "registered_at": row["registered_at"],
        "preview": {"state": preview, "completed_at": preview_at},
        "thumbnail": {"state": thumbnail, "retry_at": row["r2_due"] if thumbnail == "retry" else None},
        "flickr": {
            "state": row["flickr_state"],
            "completed_at": row["flickr_synced_at"] if row["flickr_state"] == "backed_up" else None,
        },
    }
