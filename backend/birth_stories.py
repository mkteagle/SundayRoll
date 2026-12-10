"""Household birth stories keep a curated set of existing library photos."""


def get_story(query, person_id):
    rows = query("""
        SELECT p.display_name,
               CASE WHEN p.birthday_year IS NOT NULL
                    THEN make_date(p.birthday_year, p.birthday_month, p.birthday_day) END AS birth_date,
               s.start_date, s.end_date
        FROM ugreen_people_albums p
        LEFT JOIN person_birth_stories s ON s.person_id = p.album_id
        WHERE p.album_id = %s AND (btrim(p.display_name) <> '' OR s.person_id IS NOT NULL)
    """, (person_id,))
    return rows[0] if rows else None


def save_story(query, person_id, start_date, end_date):
    rows = query("""
        INSERT INTO person_birth_stories (person_id, start_date, end_date)
        SELECT p.album_id, %s, %s
        FROM ugreen_people_albums p
        WHERE p.album_id = %s AND (
            (btrim(p.display_name) <> '' AND p.birthday_year IS NOT NULL)
            OR EXISTS (SELECT 1 FROM person_birth_stories s WHERE s.person_id = p.album_id)
        )
        ON CONFLICT (person_id) DO UPDATE
        SET start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date
        RETURNING start_date, end_date
    """, (start_date, end_date, person_id))
    return rows[0] if rows else None


def add_photos(query, person_id, photo_ids):
    return query("""
        WITH story AS (
            SELECT s.person_id FROM person_birth_stories s
            JOIN ugreen_people_albums p ON p.album_id = s.person_id
            WHERE s.person_id = %s
        ), chosen AS (
            SELECT id FROM photos WHERE id = ANY(%s::uuid[])
        ), added AS (
            INSERT INTO person_birth_story_photos (person_id, photo_id)
            SELECT story.person_id, chosen.id FROM story CROSS JOIN chosen
            WHERE (SELECT count(*) FROM chosen) = %s
            ON CONFLICT DO NOTHING RETURNING photo_id
        )
        SELECT EXISTS (SELECT 1 FROM story) AS found,
               (SELECT count(*) FROM chosen) AS available,
               (SELECT count(*) FROM added) AS changed
    """, (person_id, photo_ids, len(photo_ids)))[0]


def remove_photos(query, person_id, photo_ids):
    return query("""
        WITH story AS (
            SELECT s.person_id FROM person_birth_stories s
            JOIN ugreen_people_albums p ON p.album_id = s.person_id
            WHERE s.person_id = %s
        ), removed AS (
            DELETE FROM person_birth_story_photos
            WHERE person_id IN (SELECT person_id FROM story) AND photo_id = ANY(%s::uuid[])
            RETURNING photo_id
        )
        SELECT EXISTS (SELECT 1 FROM story) AS found, (SELECT count(*) FROM removed) AS changed
    """, (person_id, photo_ids))[0]
