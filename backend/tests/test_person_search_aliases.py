import os
from pathlib import Path
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi.testclient import TestClient
import psycopg2
from psycopg2.extras import RealDictCursor
import pytest

import main
from person_search_aliases import PersonNames, matching_people, register, resolve
from search_api import Facets, SearchCursor, by_people, read_page
from ugreen_people import list_people

DISPLAY_NAME = "Eleanor Harper"
ALIASES = ["Ellie Harper", "Eleanor Ellis", "Ellie Ellis"]
KEYS = sorted(name.lower() for name in [DISPLAY_NAME, *ALIASES])


def test_only_confirmed_full_names_are_resolved():
    query = Mock(side_effect=lambda sql, params: (
        [{"display_name": DISPLAY_NAME, "keys": KEYS}] if params[0] in KEYS else []
    ))
    for text in [DISPLAY_NAME, *ALIASES, "  eLLIE   ELLIS  "]:
        assert resolve(query, text) == PersonNames(DISPLAY_NAME, KEYS)
    for text in ["Ellie", "Ellie Ellis birthday", "Ellie Lane", ""]:
        assert resolve(query, text) is None


def test_alias_is_a_paginated_person_search_without_visual_fallback():
    client = TestClient(main.app)
    person = PersonNames(DISPLAY_NAME, KEYS)
    row = {"photo_id": "fixture", "match_type": "person", "match_name": DISPLAY_NAME}
    with patch.object(main, "validate_session", return_value={"role": "member"}), \
         patch("person_search_aliases.matching_people", return_value=[person]) as lookup, \
         patch("search_api.by_people", return_value=[row]) as hits, \
         patch.object(main, "_direct_search_page") as direct, \
         patch.object(main, "_visual_search_page") as visual:
        headers = {"X-Session-Token": "member"}
        query = {"q": ALIASES[-1], "mode": "quick", "cursor": "0:0", "limit": 1, "media": "video"}
        response = client.get("/search", params=query, headers=headers)
        assert response.status_code == 200
        assert response.json()["results"] == [row]
        assert response.json()["next_cursor"] is None
        assert not response.json()["visual_pending"]
        lookup.assert_called_once_with(main.db_query, ALIASES[-1])
        assert hits.call_args.args[2].media == "video"
        assert hits.call_args.args[-2:] == (2, 0)
        fallback = client.get("/search", params={**query, "mode": "visual"}, headers=headers)
        assert fallback.json()["results"] == []
        direct.assert_not_called()
        visual.assert_not_called()


@pytest.fixture
def catalog():
    url = os.environ.get("SUNDAYROLL_TEST_DATABASE_URL")
    if not url:
        pytest.skip("set SUNDAYROLL_TEST_DATABASE_URL to exercise PostgreSQL name-search queries")
    conn = psycopg2.connect(url)
    with conn, conn.cursor(cursor_factory=RealDictCursor) as cursor:
        # Fixture objects are private to this transaction and always rolled back.
        schema = f"alias_test_{uuid4().hex}"
        cursor.execute(f"CREATE SCHEMA {schema}; SET LOCAL search_path = {schema}")
        cursor.execute("""
            CREATE TABLE photos (
                id uuid PRIMARY KEY, legacy_photo_id text, title text DEFAULT '',
                original_filename text, taken_at timestamptz, created_at timestamptz,
                media_kind text DEFAULT 'photo', duration_seconds float, junk_classification text
            );
            CREATE TABLE photo_copies (photo_id uuid, provider text, status text, provider_key text, remote_url text);
            CREATE TABLE clusters (id text, category text, label text);
            CREATE TABLE detection_clusters (cluster_id text, category text, detection_id int);
            CREATE TABLE detections (id int, photo_id text);
            CREATE TABLE photo_people_tags (photo_id uuid, name text);
            CREATE TABLE ugreen_people_albums (
                album_id uuid, display_name text, photo_count bigint, cover_photo_id uuid
            );
            CREATE TABLE ugreen_people_photos (album_id uuid, photo_id uuid);
            CREATE TABLE ugreen_people_mismatches (album_id uuid, photo_id uuid);
        """)
        migration = Path(__file__).resolve().parents[1] / "migrations/045_person_search_aliases.sql"
        cursor.execute(migration.read_text())

        def query(sql, params):
            cursor.execute(sql, params)
            return cursor.fetchall()

        try:
            yield cursor, query
        finally:
            conn.rollback()
    conn.close()


def test_confirmed_aliases_share_results_across_sources_and_pages(catalog):
    cursor, query = catalog
    register(cursor, DISPLAY_NAME, ALIASES)
    album, secondary_album = (str(uuid4()) for _ in range(2))
    imported, shared, legacy, tagged, excluded, unrelated, alternate_album_photo = (
        str(uuid4()) for _ in range(7)
    )
    all_photos = [imported, shared, legacy, tagged, excluded, unrelated, alternate_album_photo]
    for number, photo in enumerate(all_photos, 1):
        cursor.execute("INSERT INTO photos (id, legacy_photo_id, taken_at) VALUES (%s, %s, %s)",
                       (photo, f"flickr-{number}", f"2024-01-{number:02}"))
        cursor.execute("INSERT INTO photo_copies VALUES (%s,'nas','available',NULL,NULL)", (photo,))
    cursor.execute("INSERT INTO ugreen_people_albums VALUES (%s,%s,3,%s), (%s,%s,1,%s)",
                   (album, DISPLAY_NAME, imported, secondary_album, ALIASES[0], alternate_album_photo))
    cursor.executemany("INSERT INTO ugreen_people_photos VALUES (%s, %s)", [
        (album, imported), (album, shared), (album, excluded), (secondary_album, alternate_album_photo)
    ])
    cursor.execute("INSERT INTO ugreen_people_mismatches VALUES (%s, %s)", (album, excluded))
    cursor.execute("INSERT INTO clusters VALUES ('face','people',%s)", (ALIASES[0],))
    cursor.execute("INSERT INTO detection_clusters VALUES ('face','people',1), ('face','people',2)")
    cursor.execute("INSERT INTO detections VALUES (1,%s), (2,'flickr-3')", (shared,))
    cursor.executemany("INSERT INTO photo_people_tags VALUES (%s,%s)", [
        (shared, ALIASES[1]), (tagged, ALIASES[1]), (excluded, ALIASES[1]), (unrelated, "Ellie Lane")
    ])

    for text in [DISPLAY_NAME, *ALIASES]:
        person = resolve(query, text)
        source = lambda size, offset: by_people(query, [person], Facets(), "newest", size, offset)
        position = SearchCursor(0, 0)
        results = []
        while position is not None:
            rows, position = read_page([source], position, 2)
            results.extend(rows)
        assert [r["photo_id"] for r in results] == [alternate_album_photo, tagged, legacy, shared, imported]
        assert {r["match_name"] for r in results} == {DISPLAY_NAME}
        assert {r["match_person_album_id"] for r in results} == {album}
        assert [p["album_id"] for p in list_people(query, "named", text, 10, 0)["albums"]] == [album]

    filtered = by_people(query, [resolve(query, ALIASES[-1])], Facets(date_from="2024-01-03", date_to="2024-01-04"),
                         sort="oldest")
    assert [r["photo_id"] for r in filtered] == [legacy, tagged]


def test_registration_does_not_reassign_an_existing_alias(catalog):
    cursor, query = catalog
    register(cursor, DISPLAY_NAME, ALIASES)
    register(cursor, DISPLAY_NAME, ALIASES)
    with pytest.raises(ValueError, match="already registered"):
        register(cursor, "Different Name", ALIASES[:1])
    assert resolve(query, ALIASES[0]).display_name == DISPLAY_NAME


def test_nicknames_find_known_people_without_merging_profiles(catalog):
    cursor, query = catalog
    tagged = str(uuid4())
    examples = (
        ("Michael Carter", "Mike Carter", "Michael Carter"),
        ("Kjersten Reed", "KJ Reed", "Kjersten Reed"),
        ("Kjersten Reed", " k.j. Reed ", "Kjersten Reed"),
    )
    for label in ("Michael Carter", "Mike Alvarez", "Kjersten Reed"):
        cursor.execute("INSERT INTO ugreen_people_albums VALUES (%s, %s, 1, NULL)", (str(uuid4()), label))
    for label, nickname, expected in examples:
        assert matching_people(query, label) == matching_people(query, nickname)
        assert [person.display_name for person in matching_people(query, nickname)] == [expected]
        assert [album["display_name"] for album in list_people(query, "named", nickname, 10, 0)["albums"]] == [expected]
    for text in ("mike", "michael"):
        assert {p.display_name for p in matching_people(query, text)} == {"Michael Carter", "Mike Alvarez"}
        assert {a["display_name"] for a in list_people(query, "named", text, 10, 0)["albums"]} == {
            "Michael Carter", "Mike Alvarez"
        }
    assert matching_people(query, "Mike Reed") == []
    assert matching_people(query, "KJ Reed at the beach") == []

    cursor.execute("DELETE FROM ugreen_people_albums WHERE display_name = 'Kjersten Reed'")
    cursor.execute("INSERT INTO photos (id) VALUES (%s)", (tagged,))
    cursor.execute("INSERT INTO photo_copies VALUES (%s,'nas','available',NULL,NULL)", (tagged,))
    cursor.execute("INSERT INTO photo_people_tags VALUES (%s,'Kjersten Reed')", (tagged,))
    assert matching_people(query, "KJ") == matching_people(query, "Kjersten")
    hits = by_people(query, matching_people(query, "KJ"), Facets())
    assert [(hit["photo_id"], hit["match_name"]) for hit in hits] == [(tagged, "Kjersten Reed")]
