"""Browse GPS areas and approximate, explicitly tagged countries."""
from datetime import date
import re

from fastapi import HTTPException
from library_junk import visibility

COUNTRY = re.compile(r"country:([a-z]{2}(?:-[a-z]{3})?)")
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


def _photo_filters(date_from, date_to, user_id, *, approximate=False):
    visible, params = visibility("default", user_id)
    filters = [
        visible,
        f"({_VALID_GPS}) IS NOT TRUE" if approximate else _VALID_GPS,
        _AVAILABLE,
    ]
    if date_from is not None:
        filters.append("p.taken_at >= %s::date")
        params.append(date_from)
    if date_to is not None:
        filters.append("p.taken_at < (%s::date + 1)")
        params.append(date_to)

    return filters, params


def _country_area(row, count, photos):
    return {
        "id": f"country:{row['code']}",
        "name": row["name"],
        "lat": row["latitude"],
        "lng": row["longitude"],
        "count": count,
        "photos": photos,
        "precision": "country",
    }


_COUNTRY_JOIN = """FROM photo_country_tags tag
    JOIN location_countries country ON country.code = tag.country_code
    JOIN photos p ON p.id = tag.photo_id"""


def _country_summaries(query, date_from, date_to, user_id):
    filters, params = _photo_filters(date_from, date_to, user_id, approximate=True)
    rows = query(f"""
        SELECT country.code, country.name, country.latitude, country.longitude,
               count(*) AS count, max(p.id::text) AS cover
        {_COUNTRY_JOIN}
        WHERE {" AND ".join(filters)}
        GROUP BY country.code ORDER BY country.name
    """, tuple(params))
    return [_country_area(row, row["count"], [{"photo_id": row["cover"]}]) for row in rows]


def _area_photos(query, source, filters, params, limit, offset):
    rows = query(f"""
        SELECT p.id::text AS photo_id, COALESCE(NULLIF(p.title, ''), p.original_filename, '') AS photo_title,
               p.taken_at AS date_taken, p.media_kind, p.duration_seconds,
               COUNT(*) OVER () AS count
        {source} WHERE {" AND ".join(filters)}
        ORDER BY p.taken_at DESC NULLS LAST, p.id DESC LIMIT %s OFFSET %s
    """, (*params, limit, offset))
    count = rows[0]["count"] if rows else 0
    photos = [{key: value for key, value in row.items() if key != "count"} for row in rows]
    return count, photos


def _browse_country(query, code, limit, offset, date_from, date_to, user_id):
    countries = query("SELECT code, name, latitude, longitude FROM location_countries WHERE code = %s", (code,))
    if not countries:
        raise HTTPException(404, "Unknown country.")
    filters, params = _photo_filters(date_from, date_to, user_id, approximate=True)
    filters.append("tag.country_code = %s")
    params.append(code)
    count, photos = _area_photos(query, _COUNTRY_JOIN, filters, params, limit, offset)
    return {
        "locations": [_country_area(countries[0], count, photos)] if count else [],
        "next_offset": offset + limit if offset + limit < count else None,
    }


def map_pins(query, date_from=None, date_to=None, user_id=None):
    """Return the location index without paging through photos."""
    filters, params = _photo_filters(date_from, date_to, user_id)
    rows = query(f"""
        SELECT {LAT_CELL} AS lat, {LNG_CELL} AS lng, count(*) AS count
        FROM photos p WHERE {" AND ".join(filters)}
        GROUP BY 1, 2 ORDER BY count DESC, lat, lng
    """, tuple(params))
    pins = [_area(row["lat"], row["lng"], row["count"], []) for row in rows]
    countries = _country_summaries(query, date_from, date_to, user_id)
    return {"pins": [*pins, *countries]}


def browse(query, limit, offset, place=None, date_from: date | None = None,
           date_to: date | None = None, user_id=None):
    if place is not None and (country := COUNTRY.fullmatch(place)):
        return _browse_country(query, country[1], limit, offset, date_from, date_to, user_id)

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
        count, photos = _area_photos(query, "FROM photos p", filters, params, limit, offset)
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

    result = {"locations": locations, "next_offset": next_offset, "grouping": "gps"}
    if place is None and offset == 0:
        result["approximate_locations"] = _country_summaries(query, date_from, date_to, user_id)
    return result
