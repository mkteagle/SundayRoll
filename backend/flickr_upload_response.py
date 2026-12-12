"""Interpret Flickr upload responses used by the background backup worker."""
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import re
from xml.etree import ElementTree

from fastapi import HTTPException


def duplicate_photo_id(body: str) -> str | None:
    try:
        root = ElementTree.fromstring(body)
    except ElementTree.ParseError:
        return None
    error = root.find("err")
    if error is None or error.get("code") != "9":
        return None
    photo_id = error.get("duplicate_photo_id") or error.findtext("duplicate_photo_id")
    photo_id = photo_id or root.findtext("duplicate_photo_id")
    if photo_id and re.fullmatch(r"[0-9]{1,32}", photo_id):
        return photo_id
    return None


class FlickrUploadUnavailable(HTTPException):
    def __init__(self, retry_after: int):
        super().__init__(502, "Flickr upload temporarily unavailable")
        self.retry_after = retry_after


def upload_retry_delay(status: int, body: str, retry_after: str | None) -> int | None:
    if status not in (429, 503):
        try:
            error = ElementTree.fromstring(body).find("err")
        except ElementTree.ParseError:
            return None
        if error is None or error.get("code") != "105":
            return None
    if retry_after:
        retry_after = retry_after.strip()
        if retry_after.isascii() and retry_after.isdecimal():
            try:
                return max(1, min(int(retry_after), 2_147_483_647))
            except ValueError:
                pass
        try:
            date = parsedate_to_datetime(retry_after)
            if date.tzinfo is not None:
                return max(1, int((date - datetime.now(timezone.utc)).total_seconds()) + 1)
        except (ValueError, OverflowError):
            pass
    return 60
