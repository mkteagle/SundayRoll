"""Look up owner-confirmed full names used by the same person."""

import argparse
from dataclasses import dataclass
import os


@dataclass(frozen=True)
class PersonNames:
    display_name: str
    keys: list[str]


def name_key(name):
    return " ".join(name.split()).lower()


def resolve(query, text):
    key = name_key(text)
    if not key:
        return None
    rows = query("""
        SELECT matched.display_name, array_agg(member.name_key ORDER BY member.name_key) AS keys
        FROM person_search_aliases matched
        JOIN person_search_aliases member ON member.display_name = matched.display_name
        WHERE matched.name_key = %s
        GROUP BY matched.display_name
    """, (key,))
    return PersonNames(**rows[0]) if rows else None


# Common nickname families broaden spelling when looking for named profiles.
# They never make two profiles with different labels the same person.
_NICKNAME_GROUPS = (
    ("allison", "alli", "allie"),
    ("benjamin", "ben"),
    ("christopher", "chris"),
    ("daniel", "dan", "danny"),
    ("jennifer", "jen", "jenny"),
    ("katherine", "kate", "katie", "kathy"),
    ("kjersten", "kj", "k.j."),
    ("michael", "mike", "mikey"),
    ("nicholas", "nick"),
    ("robert", "rob", "bob", "bobby"),
    ("william", "will", "bill", "billy"),
)
_NICKNAMES = {name: group for group in _NICKNAME_GROUPS for name in group}


def matching_people(query, text):
    """Resolve confirmed aliases, then look up nicknames on distinct profiles."""
    if person := resolve(query, text):
        return [person]
    first, _, surname = name_key(text).partition(" ")
    if first not in _NICKNAMES:
        return []
    rows = query("""
        WITH labels AS (
            SELECT display_name AS label FROM ugreen_people_albums WHERE display_name IS NOT NULL
            UNION
            SELECT label FROM clusters WHERE category = 'people' AND label IS NOT NULL
            UNION
            SELECT DISTINCT name FROM photo_people_tags
            WHERE split_part(lower(btrim(name)), ' ', 1) = ANY(%s)
        ), candidates AS (
            SELECT btrim(label) AS label, lower(btrim(label)) AS key
            FROM labels
            WHERE split_part(lower(btrim(label)), ' ', 1) = ANY(%s)
              AND (%s = '' OR (strpos(btrim(label), ' ') > 0
                   AND substr(lower(btrim(label)), strpos(btrim(label), ' ') + 1) = %s))
        ), people AS (
            SELECT COALESCE(lower(known.display_name), c.key) AS key,
                   COALESCE(min(known.display_name), min(c.label)) AS display_name
            FROM candidates c LEFT JOIN person_search_aliases known ON known.name_key = c.key
            GROUP BY 1
        )
        SELECT p.display_name, COALESCE(array_agg(known.name_key ORDER BY known.name_key)
               FILTER (WHERE known.name_key IS NOT NULL), ARRAY[p.key]) AS keys
        FROM people p LEFT JOIN person_search_aliases known ON known.display_name = p.display_name
        GROUP BY p.key, p.display_name ORDER BY p.display_name
    """, (list(_NICKNAMES[first]), list(_NICKNAMES[first]), surname, surname))
    return [PersonNames(**row) for row in rows]


def register(cursor, display_name, aliases):
    """Register the preferred name and aliases as one transaction."""
    display_name = " ".join(display_name.split())
    keys = sorted({name_key(name) for name in [display_name, *aliases]})
    if not display_name or "" in keys:
        raise ValueError("Person names cannot be blank.")
    for key in keys:
        cursor.execute("""
            INSERT INTO person_search_aliases (name_key, display_name) VALUES (%s, %s)
            ON CONFLICT (name_key) DO UPDATE SET display_name = EXCLUDED.display_name
            WHERE person_search_aliases.display_name = EXCLUDED.display_name
            RETURNING name_key
        """, (key, display_name))
        if cursor.fetchone() is None:
            raise ValueError(f"{key!r} is already registered to a different display name.")


def main():
    import psycopg2

    parser = argparse.ArgumentParser(description="Register alternate search names in this catalog.")
    parser.add_argument("display_name")
    parser.add_argument("aliases", nargs="+")
    args = parser.parse_args()
    if not (url := os.environ.get("DATABASE_URL")):
        parser.error("DATABASE_URL is required")
    try:
        with psycopg2.connect(url) as conn, conn.cursor() as cursor:
            register(cursor, args.display_name, args.aliases)
    except ValueError as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
