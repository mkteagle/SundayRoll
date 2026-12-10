"""Browse catalog locations by approximate GPS area."""
from datetime import date
import re

from fastapi import HTTPException
from library_junk import visibility

PLACE = re.compile(r"gps:(-?\d{1,5}):(-?\d{1,5})")
LAT_CELL = "round(p.latitude * 100)::integer"
LNG_CELL = "round(p.longitude * 100)::integer"


def _area(lat, lng, count, photos):
    return {
        "id": f"gps:{lat}:{lng}",
        "name": f"{abs(lat) / 100:.2f}° {'N' if lat >= 0 else 'S'}, {abs(lng) / 100:.2f}° {'E' if lng >= 0 else 'W'}",
        "lat": lat / 100,
        "lng": lng / 100,
        "count": count,
        "photos": photos,
    }


def browse(query, limit, offset, place=None, date_from: date | None = None,
           date_to: date | None = None, user_id=None):
    visible, params = visibility("default", user_id)
    filters = [
        visible,
        "p.latitude BETWEEN -90 AND 90 AND p.longitude BETWEEN -180 AND 180",
        "NOT (p.latitude = 0 AND p.longitude = 0)",
        """EXISTS (SELECT 1 FROM photo_copies c WHERE c.photo_id = p.id
           AND c.status = 'available' AND c.provider IN ('nas', 'flickr'))""",
    ]
    if date_from is not None:
        filters.append("p.taken_at >= %s::date")
        params.append(date_from)
    if date_to is not None:
        filters.append("p.taken_at < (%s::date + 1)")
        params.append(date_to)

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
