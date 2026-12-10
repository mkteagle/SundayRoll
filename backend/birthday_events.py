"""Birthday celebrations confirmed by the household and photos to review."""

from library_api import AVAILABLE, JOINS


BIRTHDAY_TAG = r"(?:^|[^[:alnum:]])(?:birth[ _-]?days?|bday)(?:$|[^[:alnum:]])"

# Match an explicit birthday label in the catalog. Ordinary photos taken on
# someone's birthday are available in the reviewer's unfiltered date picker.
HAS_BIRTHDAY_TAG = """(
    concat_ws(' ', p.title, p.original_filename, p.description) ~* %(tag)s
    OR EXISTS (
        SELECT 1 FROM ugreen_category_photos label
        WHERE label.photo_id = p.id AND label.source_label ~* %(tag)s
    )
    OR EXISTS (
        SELECT 1 FROM album_photos membership JOIN albums album ON album.id = membership.album_id
        WHERE membership.photo_id = p.id AND album.name ~* %(tag)s
    )
)"""

EVENT_DETAILS = """
    SELECT e.id::text, e.person_id::text, e.event_date, e.title, person.display_name,
           cover.photo_id::text AS cover_photo_id, cover.media_kind AS cover_media_kind,
           COALESCE(cover.photo_count, 0) AS photo_count
    FROM birthday_events e
    LEFT JOIN ugreen_people_albums person ON person.album_id = e.person_id
    LEFT JOIN LATERAL (
        SELECT p.id AS photo_id, p.media_kind, count(*) OVER () AS photo_count
""" + JOINS + """
        JOIN birthday_event_photos member ON member.photo_id = p.id AND member.event_id = e.id
        WHERE """ + AVAILABLE + """
        ORDER BY (p.media_kind = 'photo') DESC, p.taken_at ASC NULLS LAST, p.id
        LIMIT 1
    ) cover ON true
"""

ELIGIBLE_PERSON = """
    SELECT album_id FROM ugreen_people_albums
    WHERE album_id = %s AND btrim(display_name) <> ''
      AND (birthday_year IS NULL OR make_date(birthday_year, birthday_month, birthday_day) <= %s)
"""


def get_event(query, event_id):
    rows = query(EVENT_DETAILS + " WHERE e.id = %s", (event_id,))
    return rows[0] if rows else None


def list_events(query, person_id, limit, offset):
    where = "WHERE e.person_id = %s" if person_id else ""
    params = (person_id, limit + 1, offset) if person_id else (limit + 1, offset)
    rows = query(EVENT_DETAILS + f" {where} ORDER BY e.event_date DESC, e.id DESC LIMIT %s OFFSET %s", params)
    return {"events": rows[:limit], "next_offset": offset + limit if len(rows) > limit else None}


def create_event(query, person_id, event_date, title):
    rows = query(f"""
        INSERT INTO birthday_events (person_id, event_date, title)
        SELECT album_id, %s, %s FROM ({ELIGIBLE_PERSON}) person
        ON CONFLICT (person_id, event_date) DO UPDATE SET person_id = EXCLUDED.person_id
        RETURNING id::text
    """, (event_date, title, person_id, event_date))
    return rows[0] if rows else None


def update_event(query, event_id, person_id, event_date, title):
    return query(f"""
        WITH person AS ({ELIGIBLE_PERSON}), updated AS (
            UPDATE birthday_events e SET person_id = person.album_id, event_date = %s, title = %s
            FROM person WHERE e.id = %s RETURNING e.id
        )
        SELECT EXISTS (SELECT 1 FROM birthday_events WHERE id = %s) AS found,
               EXISTS (SELECT 1 FROM updated) AS updated
    """, (person_id, event_date, event_date, title, event_id, event_id))[0]


def delete_event(query, event_id):
    return bool(query("DELETE FROM birthday_events WHERE id = %s RETURNING id", (event_id,)))


def edit_photos(query, event_id, photo_ids, action):
    if action == "add":
        return query("""
            WITH event AS (SELECT id FROM birthday_events WHERE id = %s),
            chosen AS (SELECT id FROM photos WHERE id = ANY(%s::uuid[])),
            changed AS (
                INSERT INTO birthday_event_photos (event_id, photo_id)
                SELECT event.id, chosen.id FROM event CROSS JOIN chosen
                WHERE (SELECT count(*) FROM chosen) = %s
                ON CONFLICT DO NOTHING RETURNING photo_id
            )
            SELECT EXISTS (SELECT 1 FROM event) AS found,
                   (SELECT count(*) FROM chosen) AS available,
                   (SELECT count(*) FROM changed) AS changed
        """, (event_id, photo_ids, len(photo_ids)))[0]
    return query("""
        WITH event AS (SELECT id FROM birthday_events WHERE id = %s), changed AS (
            DELETE FROM birthday_event_photos WHERE event_id IN (SELECT id FROM event)
                AND photo_id = ANY(%s::uuid[]) RETURNING photo_id
        )
        SELECT EXISTS (SELECT 1 FROM event) AS found, (SELECT count(*) FROM changed) AS changed
    """, (event_id, photo_ids))[0]


def suggestions(query, person_id, before, limit):
    person_join = ""
    person_filter = ""
    if person_id:
        person_join = "JOIN ugreen_people_albums person ON person.album_id = %(person_id)s"
        person_filter = """
            AND (person.birthday_year IS NULL OR capture.day > make_date(
                    person.birthday_year, person.birthday_month, person.birthday_day))
            AND (
                EXISTS (
                    SELECT 1 FROM ugreen_people_photos face
                    WHERE face.album_id = person.album_id AND face.photo_id = p.id
                      AND NOT EXISTS (
                          SELECT 1 FROM ugreen_people_mismatches correction
                          WHERE correction.album_id = face.album_id AND correction.photo_id = face.photo_id
                      )
                )
                OR (person.birthday_month IS NOT NULL AND (
                    SELECT LEAST(delta, 366 - delta) <= 7 FROM (
                        SELECT abs(make_date(2000, person.birthday_month, person.birthday_day)
                            - make_date(2000, EXTRACT(MONTH FROM capture.day)::integer,
                                              EXTRACT(DAY FROM capture.day)::integer)) AS delta
                    ) distance
                ))
            )
        """
    before_filter = "AND p.taken_at < %(before)s" if before else ""
    rows = query(f"""
        /*kindred-catalog-aggregate*/ WITH cues AS (
            SELECT id AS photo_id FROM photos
            WHERE concat_ws(' ', title, original_filename, description) ~* %(tag)s
            UNION
            SELECT photo_id FROM ugreen_category_photos WHERE source_label ~* %(tag)s
            UNION
            SELECT member.photo_id FROM album_photos member JOIN albums album ON album.id = member.album_id
            WHERE album.name ~* %(tag)s
        ), candidates AS MATERIALIZED (
            SELECT p.id, p.media_kind, capture.day
            {JOINS}
            JOIN cues ON cues.photo_id = p.id
            {person_join}
            CROSS JOIN LATERAL (SELECT p.taken_at::date AS day) capture
            WHERE p.taken_at IS NOT NULL {before_filter} AND {AVAILABLE}
              {person_filter}
              AND NOT EXISTS (SELECT 1 FROM birthday_event_photos saved WHERE saved.photo_id = p.id)
        ), days AS (
            SELECT day, count(*) AS photo_count FROM candidates
            GROUP BY day ORDER BY day DESC LIMIT %(limit)s
        )
        SELECT days.day AS event_date, days.photo_count, cover.id::text AS cover_photo_id,
               cover.media_kind AS cover_media_kind
        FROM days
        JOIN LATERAL (
            SELECT id, media_kind FROM candidates WHERE day = days.day
            ORDER BY (media_kind = 'photo') DESC, id LIMIT 1
        ) cover ON true
        ORDER BY days.day DESC
    """, {"tag": BIRTHDAY_TAG, "person_id": person_id, "before": before, "limit": limit + 1})
    return {"suggestions": rows[:limit], "next_before": rows[limit - 1]["event_date"] if len(rows) > limit else None}
