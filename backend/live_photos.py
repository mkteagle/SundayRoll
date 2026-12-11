"""Identify Live Photo motion with Apple's embedded pairing metadata."""
from uuid import UUID


MEDIA_KINDS = {"all", "photo", "video", "live_photo"}
VIDEO = "p.media_kind = 'video' AND p.live_photo_content_id IS NULL"
LIVE_PHOTO = "p.media_kind = 'video' AND p.live_photo_content_id IS NOT NULL"
QUICKTIME_CONTENT_ID = "com.apple.quicktime.content.identifier"


def content_identifier(value):
    """Normalize Apple's generated UUID; ignore arbitrary or malformed tags."""
    if not isinstance(value, str):
        return None
    try:
        identifier = UUID(value.strip())
    except ValueError:
        return None
    return str(identifier) if identifier.int else None


def media_predicate(media):
    """Return a fixed SQL predicate and parameters for a validated media value."""
    if media == "all":
        return "TRUE", []
    if media == "video":
        return "p.media_kind = %s AND p.live_photo_content_id IS NULL", ["video"]
    if media == "live_photo":
        return "p.media_kind = %s AND p.live_photo_content_id IS NOT NULL", ["video"]
    return "p.media_kind = %s", ["photo"]
