"""Read-only seasonal collections built from the photo catalog."""

from datetime import date
import json
from pathlib import Path

from library_junk import visibility

CHRISTMAS_TEXT = r"\m(christmas|xmas|opening presents|unwrapping gifts|wrapped presents|christmas tree)\M"
CHRISTMAS_TAG = r"\m(christmas|xmas|gift|gifts|present|presents|gift wrapping)\M"
PROMPTS = json.loads(Path(__file__).with_name("seasonal_prompt_vectors.json").read_text())
GIFT_DISTANCE = 0.76

def _vector_match():
    """Use text prompts encoded with the same CLIP model as catalog photos."""
    vectors = PROMPTS["vectors"]
    values = ", ".join("(%s::vector)" for _ in vectors)
    match = f"""EXISTS (
        SELECT 1 FROM photo_embeddings image
        CROSS JOIN (VALUES {values}) AS cue(embedding)
        WHERE image.photo_id IN (p.id::text, p.legacy_photo_id)
          AND image.clip_embedding IS NOT NULL AND image.clip_embedding <=> cue.embedding <= %s
    )"""
    encoded = [json.dumps(vector, separators=(",", ":")) for vector in vectors]
    return match, [*encoded, GIFT_DISTANCE]


def christmas_matches(year=None):
    """Christmas Day plus confirmed holiday photos from the surrounding week."""
    visual_match, visual_params = _vector_match()
    years = "SELECT %s::integer AS year" if year is not None else (
        "SELECT year FROM generate_series(1900, %s::integer) AS years(year)"
    )
    order = "COALESCE(p.taken_at, '0001-01-01'::timestamptz)"
    params = [year if year is not None else date.today().year, CHRISTMAS_TEXT, CHRISTMAS_TEXT, CHRISTMAS_TAG, *visual_params]
    sql = f"""
        WITH years AS ({years}),
        candidates AS (
            SELECT p.id AS photo_id, y.year, p.taken_at, p.media_kind,
                   p.taken_at >= make_date(y.year, 12, 25)
                     AND p.taken_at < make_date(y.year, 12, 26) AS christmas_day,
                   (concat_ws(' ', p.title, p.original_filename, p.description) ~* %s
                    OR EXISTS (
                        SELECT 1 FROM album_photos ap JOIN albums a ON a.id = ap.album_id
                        WHERE ap.photo_id = p.id AND a.name ~* %s
                    )
                    OR EXISTS (
                        SELECT 1 FROM ugreen_category_photos labels
                        WHERE labels.photo_id = p.id AND labels.source_label ~* %s
                    )
                    OR {visual_match}) AS has_christmas_cue
            FROM years y
            JOIN photos p ON {order} >= make_date(y.year, 12, 21)
                         AND {order} < make_date(y.year, 12, 29)
        )
        SELECT photo_id, year, taken_at, media_kind, has_christmas_cue
        FROM candidates WHERE christmas_day OR has_christmas_cue
    """
    return sql, params


def christmas_collections(query, user_id):
    from library_api import AVAILABLE, JOINS

    matches, params = christmas_matches()
    visible, viewer_params = visibility("default", user_id)
    return query(f"""
        /*kindred-catalog-aggregate*/ WITH matches AS ({matches})
        SELECT matches.year, count(*) AS count, count(*) FILTER (WHERE matches.has_christmas_cue) AS matched_count,
               (array_agg(p.id::text ORDER BY matches.has_christmas_cue DESC,
                    (matches.media_kind = 'photo') DESC, matches.taken_at DESC, p.id DESC))[1] AS cover_photo_id,
               (array_agg(matches.media_kind ORDER BY matches.has_christmas_cue DESC,
                    (matches.media_kind = 'photo') DESC, matches.taken_at DESC, p.id DESC))[1] AS cover_media_kind
        {JOINS}
        JOIN matches ON matches.photo_id = p.id
        WHERE {AVAILABLE} AND {visible}
        GROUP BY matches.year ORDER BY matches.year DESC
    """, tuple(params + viewer_params))
