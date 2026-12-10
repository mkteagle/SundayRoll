"""Browse GPS areas and locate albums from their catalog photos."""
from datetime import date
import re

from fastapi import HTTPException
from library_junk import visibility

PLACE = re.compile(r"gps:(-?\d{1,5}):(-?\d{1,5})")
LAT_CELL = "round(p.latitude * 100)::integer"
LNG_CELL = "round(p.longitude * 100)::integer"


_VALID_GPS = """p.latitude BETWEEN -90 AND 90 AND p.longitude BETWEEN -180 AND 180
                AND NOT (p.latitude = 0 AND p.longitude = 0)"""
_AVAILABLE = """EXISTS (SELECT 1 FROM photo_copies c WHERE c.photo_id = p.id
                        AND c.status = 'available' AND c.provider IN ('nas', 'flickr'))"""


def album_locations(query, album_ids, user_id=None):
    """Use a real photo from each album's most photographed GPS area."""
    if not album_ids:
        return {}
    visible, params = visibility("default", user_id)
    rows = query(f"""
        WITH located AS (
            SELECT ap.album_id, p.id AS photo_id, p.latitude, p.longitude, p.media_kind, p.taken_at,
                   count(*) OVER (PARTITION BY ap.album_id, {LAT_CELL}, {LNG_CELL}) AS area_count
            FROM album_photos ap
            JOIN photos p ON p.id = ap.photo_id
            WHERE ap.album_id = ANY(%s::uuid[]) AND {visible} AND {_VALID_GPS} AND {_AVAILABLE}
        )
        SELECT DISTINCT ON (album_id) album_id, photo_id::text, latitude, longitude, media_kind
        FROM located
        ORDER BY album_id, area_count DESC, (media_kind = 'photo') DESC, taken_at DESC NULLS LAST, photo_id
    """, (album_ids, *params))
    return {
        str(row["album_id"]): {key: value for key, value in row.items() if key != "album_id"}
        for row in rows
    }


def _area(lat, lng, count, photos):
    return {
        "id": f"gps:{lat}:{lng}",
        "name": f"{abs(lat) / 100:.2f}° {'N' if lat >= 0 else 'S'}, {abs(lng) / 100:.2f}° {'E' if lng >= 0 else 'W'}",
        "lat": lat / 100,
        "lng": lng / 100,
        "count": count,
        "photos": photos,
    }


def _photo_filters(date_from, date_to, user_id):
    visible, params = visibility("default", user_id)
    filters = [
        visible,
        _VALID_GPS,
        _AVAILABLE,
    ]
    if date_from is not None:
        filters.append("p.taken_at >= %s::date")
        params.append(date_from)
    if date_to is not None:
        filters.append("p.taken_at < (%s::date + 1)")
        params.append(date_to)

    return filters, params


def map_pins(query, date_from=None, date_to=None, user_id=None):
    """Return the complete GPS index without media payloads or list pagination."""
    filters, params = _photo_filters(date_from, date_to, user_id)
    rows = query(f"""
        SELECT {LAT_CELL} AS lat, {LNG_CELL} AS lng, count(*) AS count
        FROM photos p WHERE {" AND ".join(filters)}
        GROUP BY 1, 2 ORDER BY count DESC, lat, lng
    """, tuple(params))
    pins = [_area(row["lat"], row["lng"], row["count"], []) for row in rows]
    return {"pins": pins}


def browse(query, limit, offset, place=None, date_from: date | None = None,
           date_to: date | None = None, user_id=None):
    filters, params = _photo_filters(date_from, date_to, user_id)

    if place is not None:
        match = PLACE.fullmatch(place)
        if not match:
            raise HTTPException(400, "Unknown GPS area.")
        latitude, longitude = map(int, match.groups())
        if abs(latitude) > 9000 or abs(longitude) > 18000:
            raise HTTPException(400, "Unknown GPS area.")
        filters.extend([f"{LAT_CELL} = %s", f"{LNG_CELL} = %s"])
        params.extend([latitude, longitude])
        where = " AND ".join(filters)
        rows = query(f"""
            SELECT p.id::text AS photo_id, COALESCE(NULLIF(p.title, ''), p.original_filename, '') AS photo_title,
                   p.taken_at AS date_taken, p.media_kind, p.duration_seconds,
                   COUNT(*) OVER () AS count
            FROM photos p WHERE {where}
            ORDER BY p.taken_at DESC NULLS LAST, p.id DESC LIMIT %s OFFSET %s
        """, (*params, limit, offset))
        count = rows[0]["count"] if rows else 0
        photos = [{key: value for key, value in row.items() if key != "count"} for row in rows]
        locations = [_area(latitude, longitude, count, photos)] if count else []
        next_offset = offset + limit if offset + limit < count else None
    else:
        where = " AND ".join(filters)
        rows = query(f"""
            SELECT {LAT_CELL} AS lat, {LNG_CELL} AS lng, COUNT(*) AS count, MAX(p.id::text) AS cover
            FROM photos p WHERE {where}
            GROUP BY 1, 2 ORDER BY count DESC, lat, lng LIMIT %s OFFSET %s
        """, (*params, limit + 1, offset))
        locations = [_area(row["lat"], row["lng"], row["count"], [{"photo_id": row["cover"]}])
                     for row in rows[:limit]]
        next_offset = offset + limit if len(rows) > limit else None

    return {"locations": locations, "next_offset": next_offset, "grouping": "gps"}
