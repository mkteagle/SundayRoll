"""Read imported People albums and apply Kindred's saved corrections."""

from person_search_aliases import matching_people, name_key
from ugreen_categories import matched_photo_page


MISMATCH_EXISTS = """EXISTS (
    SELECT 1 FROM ugreen_people_mismatches m
    WHERE m.album_id = membership.album_id AND m.photo_id = membership.photo_id
)"""


VISIBLE_COVER = f"""CASE WHEN EXISTS (
    SELECT 1 FROM ugreen_people_mismatches m
    WHERE m.album_id = a.album_id AND m.photo_id = a.cover_photo_id
) THEN (
    SELECT membership.photo_id FROM ugreen_people_photos membership
    WHERE membership.album_id = a.album_id AND NOT {MISMATCH_EXISTS}
    ORDER BY membership.photo_id LIMIT 1
) ELSE a.cover_photo_id END"""


def cover_thumbnail(thumbnail_bucket):
    if not thumbnail_bucket:
        return "", "", ()
    from r2_thumbnails import THUMBNAIL_PREFIX

    return (
        ", thumbnail.object_key AS thumbnail_object_key",
        """LEFT JOIN r2_thumbnail_objects thumbnail ON thumbnail.bucket = %s
            AND thumbnail.object_key = %s || a.cover_photo_id::text || '.jpg'""",
        (thumbnail_bucket, THUMBNAIL_PREFIX),
    )


def list_people(query, name_state, name_search, limit, offset, *, thumbnail_bucket=None):
    name_filter = {
        "named": "a.display_name IS NOT NULL",
        "unnamed": "a.display_name IS NULL AND NOT a.hidden_from_unnamed",
        "hidden": "a.display_name IS NULL AND a.hidden_from_unnamed",
    }[name_state]
    people = matching_people(query, name_search) if name_search and name_state == "named" else []
    params = (limit + 1, offset)
    search_filter = ""
    if people:
        search_filter = "AND lower(btrim(a.display_name)) = ANY(%s)"
        params = ([name_key(person.display_name) for person in people], *params)
    elif name_search:
        search_filter = "AND strpos(lower(a.display_name), lower(%s)) > 0"
        params = (name_search, *params)
    thumbnail_column, thumbnail_join, thumbnail_params = cover_thumbnail(thumbnail_bucket)
    rows = query(f"""
        WITH page AS MATERIALIZED (
            SELECT a.album_id, a.display_name, a.photo_count, a.cover_photo_id
            FROM ugreen_people_albums a
            WHERE {name_filter} {search_filter}
            ORDER BY a.photo_count DESC, a.album_id DESC LIMIT %s OFFSET %s
        ), visible AS (
            SELECT a.album_id, a.display_name, a.photo_count AS imported_count,
                   greatest(a.photo_count - corrections.total, 0) AS photo_count,
                   {VISIBLE_COVER} AS cover_photo_id
            FROM page a
            CROSS JOIN LATERAL (
                SELECT count(*) AS total FROM ugreen_people_mismatches m
                JOIN ugreen_people_photos p USING (album_id, photo_id)
                WHERE m.album_id = a.album_id
            ) corrections
        )
        SELECT a.album_id::text, a.display_name, a.photo_count, a.cover_photo_id::text,
               cover.media_kind AS cover_media_kind {thumbnail_column}
        FROM visible a LEFT JOIN photos cover ON cover.id = a.cover_photo_id
        {thumbnail_join}
        ORDER BY a.imported_count DESC, a.album_id DESC
    """, (*params, *thumbnail_params))
    return {"albums": rows[:limit], "next_offset": offset + limit if len(rows) > limit else None}


def people_photos(query, album_id, cursor, limit, removed=False, *, media=None):
    visibility = MISMATCH_EXISTS if removed else f"NOT {MISMATCH_EXISTS}"
    media_filter = """AND EXISTS (
        SELECT 1 FROM photos p WHERE p.id = membership.photo_id AND p.media_kind = %s
    )""" if media else ""
    params = (album_id, media) if media else (album_id,)
    return matched_photo_page(query, f"""
        SELECT photo_id FROM ugreen_people_photos membership
        WHERE album_id = %s AND {visibility} {media_filter}
    """, params, cursor, limit)


def person_profile(query, album_id, *, thumbnail_bucket=None):
    thumbnail_column, thumbnail_join, thumbnail_params = cover_thumbnail(thumbnail_bucket)
    rows = query(f"""
        WITH profile AS (
            SELECT a.display_name, (a.display_name IS NULL AND a.hidden_from_unnamed) AS hidden_from_unnamed,
                CASE WHEN a.birthday_month IS NOT NULL THEN
                json_build_object('month', a.birthday_month, 'day', a.birthday_day, 'year', a.birthday_year)
                END AS birthday,
                EXISTS (SELECT 1 FROM person_birth_stories WHERE person_id = a.album_id) AS has_birth_story,
                {VISIBLE_COVER} AS cover_photo_id
            FROM ugreen_people_albums a
            WHERE a.album_id = %s
        )
        SELECT a.display_name, a.birthday, a.has_birth_story, a.hidden_from_unnamed, a.cover_photo_id::text,
            cover.media_kind AS cover_media_kind {thumbnail_column}
        FROM profile a LEFT JOIN photos cover ON cover.id = a.cover_photo_id
        {thumbnail_join}
    """, (album_id, *thumbnail_params))
    return rows[0] if rows else None


def set_person_name(query, album_id, display_name):
    rows = query("""
        UPDATE ugreen_people_albums
        SET display_name = %s, display_name_edited = TRUE, hidden_from_unnamed = FALSE
        WHERE album_id = %s
        RETURNING display_name
    """, (display_name, album_id))
    return rows[0] if rows else None


def set_person_hidden(query, album_id, hidden):
    rows = query("""
        UPDATE ugreen_people_albums
        SET hidden_from_unnamed = %s
        WHERE album_id = %s AND display_name IS NULL
        RETURNING hidden_from_unnamed
    """, (hidden, album_id))
    return rows[0] if rows else None


def set_person_birthday(query, album_id, month, day, year):
    rows = query("""
        UPDATE ugreen_people_albums
        SET birthday_month = %s, birthday_day = %s, birthday_year = %s
        WHERE album_id = %s AND btrim(display_name) <> ''
        RETURNING display_name, CASE WHEN birthday_month IS NOT NULL
            THEN json_build_object('month', birthday_month, 'day', birthday_day, 'year', birthday_year)
            END AS birthday,
            EXISTS (SELECT 1 FROM person_birth_stories WHERE person_id = ugreen_people_albums.album_id)
                AS has_birth_story
    """, (month, day, year, album_id))
    return rows[0] if rows else None


def people_together(query, album_ids, cursor, limit):
    # Start from the smallest album so the other albums are checked by their primary keys.
    return matched_photo_page(query, f"""
        SELECT membership.photo_id FROM ugreen_people_photos membership
        WHERE membership.album_id = (
            SELECT album_id FROM ugreen_people_albums
            WHERE album_id = ANY(%s::uuid[])
            ORDER BY photo_count, album_id LIMIT 1
        ) AND NOT {MISMATCH_EXISTS}
        AND NOT EXISTS (
            SELECT 1 FROM unnest(%s::uuid[]) AS selected(album_id)
            WHERE selected.album_id <> membership.album_id
              AND (
                NOT EXISTS (
                    SELECT 1 FROM ugreen_people_photos p
                    WHERE p.album_id = selected.album_id AND p.photo_id = membership.photo_id
                ) OR EXISTS (
                    SELECT 1 FROM ugreen_people_mismatches m
                    WHERE m.album_id = selected.album_id AND m.photo_id = membership.photo_id
                )
            )
        )
    """, (album_ids, album_ids), cursor, limit, include_count=cursor is None)


def mark_mismatch(query, album_id, photo_id):
    return query("""
        WITH membership AS (
            SELECT album_id, photo_id FROM ugreen_people_photos WHERE album_id = %s AND photo_id = %s
        ), added AS (
            INSERT INTO ugreen_people_mismatches (album_id, photo_id) SELECT album_id, photo_id FROM membership
            ON CONFLICT DO NOTHING RETURNING 1
        )
        SELECT EXISTS (SELECT 1 FROM membership) AS found, EXISTS (SELECT 1 FROM added) AS changed
    """, (album_id, photo_id))[0]


def restore_match(query, album_id, photo_id):
    return bool(query("""
        DELETE FROM ugreen_people_mismatches WHERE album_id = %s AND photo_id = %s RETURNING 1
    """, (album_id, photo_id)))
