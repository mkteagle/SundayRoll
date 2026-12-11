"""Read-only seasonal collections built from the photo catalog."""

from dataclasses import dataclass
from datetime import date
import json
from pathlib import Path
from typing import Literal

from library_junk import visibility
from r2_thumbnails import THUMBNAIL_PREFIX

CHRISTMAS_TEXT = r"\m(christmas|xmas|opening presents|unwrapping gifts|wrapped presents|christmas tree)\M"
CHRISTMAS_TAG = r"\m(christmas|xmas)\M"
CHRISTMAS_CARD_TEXT = r"(?:^|[^[:alnum:]])(?:christmas|x[ _-]?mas|holiday)[ _-]+cards?(?:$|[^[:alnum:]])"
CARD_YEAR = r"(?:^|[^[:alnum:]])((?:19[0-9]{2}|20[0-9]{2}))(?:$|[^[:alnum:]])"
# These fields have trigram indexes. Search the indexed columns directly so
# opening a card album does not scan the entire photo catalog on each page.
CHRISTMAS_CARD_IDS = """
    SELECT id AS photo_id FROM photos
    WHERE title ~* %s OR original_filename ~* %s
       OR (description <> '' AND description ~* %s)
    UNION
    SELECT photo_id FROM photo_copies
    WHERE provider = 'nas' AND status = 'available' AND provider_key ~* %s
"""
UNDATED_CARD_YEAR = 0
GIFT_DISTANCE = 0.76


Holiday = Literal["christmas", "christmas-cards", "halloween", "new-years", "valentines-day", "easter"]


@dataclass(frozen=True)
class HolidayRule:
    month_and_day: tuple[int, int] | None
    pattern: str
    days_before: int
    days_after: int


HOLIDAY_RULES: dict[str, HolidayRule] = {
    "christmas": HolidayRule((12, 25), CHRISTMAS_TEXT, 4, 3),
    "halloween": HolidayRule((10, 31), r"halloween|trick[ _-]+or[ _-]+treat(ing)?|trunk[ _-]+or[ _-]+treat(ing)?", 7, 3),
    "new-years": HolidayRule((1, 1), r"new[ _-]+year(['’]?s)?", 2, 2),
    "valentines-day": HolidayRule((2, 14), r"valentine(['’]?s)?", 7, 3),
    "easter": HolidayRule(None, r"easter|egg[ _-]+hunts?", 7, 3),
}


def easter_sunday(year):
    """Gregorian Easter using Oudin's algorithm from the U.S. Naval Observatory."""
    century = year // 100
    lunar_cycle = year % 19
    correction = (century - 17) // 25
    moon = (century - century // 4 - (century - correction) // 3 + 19 * lunar_cycle + 15) % 30
    moon -= (moon // 28) * (1 - (moon // 28) * (29 // (moon + 1)) * ((21 - lunar_cycle) // 11))
    weekday = (year + year // 4 + moon + 2 - century + century // 4) % 7
    offset = moon - weekday
    month = 3 + (offset + 40) // 44
    return date(year, month, offset + 28 - 31 * (month // 4))


def _vector_match():
    """Use text prompts encoded with the same CLIP model as catalog photos."""
    vectors = json.loads(Path(__file__).with_name("seasonal_prompt_vectors.json").read_text())["vectors"]
    values = ", ".join("(%s::vector)" for _ in vectors)
    match = f"""EXISTS (
        SELECT 1 FROM photo_embeddings image
        CROSS JOIN (VALUES {values}) AS cue(embedding)
        WHERE image.photo_id IN (p.id::text, p.legacy_photo_id)
          AND image.clip_embedding IS NOT NULL AND image.clip_embedding <=> cue.embedding <= %s
    )"""
    encoded = [json.dumps(vector, separators=(",", ":")) for vector in vectors]
    return match, [*encoded, GIFT_DISTANCE]


def _christmas_card_matches(year):
    # A card's printed year can be earlier than when it was scanned.
    params = [CARD_YEAR, CARD_YEAR, CARD_YEAR, UNDATED_CARD_YEAR, *([CHRISTMAS_CARD_TEXT] * 4)]
    year_filter = ""
    if year is not None:
        year_filter = "WHERE year = %s"
        params.append(year)
    sql = f"""
        SELECT photo_id, year, taken_at, media_kind, TRUE AS has_holiday_cue
        FROM (
            SELECT p.id AS photo_id, p.taken_at, p.media_kind,
                   COALESCE(substring(p.title FROM %s)::integer,
                            substring(p.original_filename FROM %s)::integer,
                            substring(source.provider_key FROM %s)::integer,
                            EXTRACT(YEAR FROM p.taken_at)::integer, %s) AS year
            FROM photos p
            JOIN ({CHRISTMAS_CARD_IDS}) matches ON matches.photo_id = p.id
            LEFT JOIN photo_copies source ON source.photo_id = p.id
              AND source.provider = 'nas' AND source.status = 'available'
        ) cards
        {year_filter}
    """
    return sql, params


def holiday_matches(holiday: Holiday, year=None):
    """Find cards or holiday media grouped by year."""
    if holiday == "christmas-cards":
        return _christmas_card_matches(year)

    rule = HOLIDAY_RULES[holiday]
    is_new_years = holiday == "new-years"
    year_list = [year] if year is not None else range(1900, date.today().year + 1 + int(is_new_years))
    dates = [date(value, *rule.month_and_day) if rule.month_and_day else easter_sunday(value) for value in year_list]
    christmas = holiday == "christmas"
    visual_match, visual_params = _vector_match() if christmas else ("FALSE", [])
    # A Christmas album needs a holiday cue even on December 25.
    membership = "has_holiday_cue" if christmas else "holiday_day OR has_holiday_cue"
    # The collection index both filters and ranks by the cue. Evaluate its
    # text and vector checks once per candidate for both uses.
    materialized = "MATERIALIZED " if year is None else ""
    order = "COALESCE(p.taken_at, '0001-01-01'::timestamptz)"
    # An underscore separates words in many imported filenames.
    pattern = rule.pattern if christmas else rf"(?:^|[^[:alnum:]])(?:{rule.pattern})(?:$|[^[:alnum:]])"
    params = [dates, int(is_new_years), pattern, pattern, CHRISTMAS_TAG if christmas else pattern,
              *visual_params, rule.days_before, rule.days_after + 1, *([CHRISTMAS_CARD_TEXT] * 4)]
    sql = f"""
        WITH years AS (
            SELECT EXTRACT(YEAR FROM holiday_date)::integer AS year, holiday_date
            FROM unnest(%s::date[]) AS dates(holiday_date)
        ),
        candidates AS {materialized}(
            SELECT p.id AS photo_id, y.year, p.taken_at, p.media_kind,
                   p.taken_at >= y.holiday_date - %s
                     AND p.taken_at < y.holiday_date + 1 AS holiday_day,
                   (concat_ws(' ', p.title, p.original_filename, p.description) ~* %s
                    OR EXISTS (
                        SELECT 1 FROM album_photos ap JOIN albums a ON a.id = ap.album_id
                        WHERE ap.photo_id = p.id AND a.name ~* %s
                    )
                    OR EXISTS (
                        SELECT 1 FROM ugreen_category_photos labels
                        WHERE labels.photo_id = p.id AND labels.source_label ~* %s
                    )
                    OR {visual_match}) AS has_holiday_cue
            FROM years y
            JOIN photos p ON {order} >= y.holiday_date - %s
                         AND {order} < y.holiday_date + %s
            WHERE p.id NOT IN ({CHRISTMAS_CARD_IDS})
        )
        SELECT photo_id, year, taken_at, media_kind, has_holiday_cue
        FROM candidates WHERE {membership}
    """
    return sql, params


def holiday_collections(query, user_id, holiday: Holiday, thumbnail_bucket=None):
    from library_api import AVAILABLE, JOINS

    matches, params = holiday_matches(holiday)
    visible, viewer_params = visibility("default", user_id)
    return query(f"""
        /*kindred-catalog-aggregate*/ WITH matches AS ({matches}), covers AS (
            SELECT matches.*, preview.object_key AS thumbnail_object_key,
                   row_number() OVER (PARTITION BY matches.year ORDER BY
                       (preview.object_key IS NOT NULL OR source.preview_ready_at IS NOT NULL) DESC,
                       matches.has_holiday_cue DESC, (matches.media_kind = 'photo') DESC,
                       (preview.object_key IS NOT NULL) DESC, matches.taken_at DESC, p.id DESC) AS cover_rank
            {JOINS}
            JOIN matches ON matches.photo_id = p.id
            LEFT JOIN nas_source_files source ON source.photo_id = n.photo_id
            LEFT JOIN r2_thumbnail_objects preview ON preview.bucket = %s
              AND preview.object_key = %s || p.id::text || '.jpg'
            WHERE {AVAILABLE} AND {visible}
        )
        SELECT year, count(*) AS count, count(*) FILTER (WHERE has_holiday_cue) AS matched_count,
               max(photo_id::text) FILTER (WHERE cover_rank = 1) AS cover_photo_id,
               max(media_kind) FILTER (WHERE cover_rank = 1) AS cover_media_kind,
               max(thumbnail_object_key) FILTER (WHERE cover_rank = 1) AS thumbnail_object_key
        FROM covers GROUP BY year ORDER BY year DESC
    """, tuple(params + [thumbnail_bucket, THUMBNAIL_PREFIX] + viewer_params))
