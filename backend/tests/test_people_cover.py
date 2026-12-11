"""People cover signing and replacement against a disposable catalog."""

import os
from unittest.mock import Mock
from uuid import uuid4

from fastapi.testclient import TestClient
import psycopg2
from psycopg2.extras import RealDictCursor
import pytest

import app
from db_migrations import apply_migrations
import main


def test_people_cover_is_batched_private_and_respects_corrections(monkeypatch):
    dsn = os.environ.get("SUNDAYROLL_MEDIA_TEST_DATABASE")
    if not dsn:
        pytest.skip("Set SUNDAYROLL_MEDIA_TEST_DATABASE to a disposable pgvector database")
    apply_migrations(dsn)
    connection = psycopg2.connect(dsn, cursor_factory=RealDictCursor)
    try:
        def query(sql, params=(), *, fetch=True):
            with connection.cursor() as cur:
                cur.execute(sql, params)
                return [dict(row) for row in cur.fetchall()] if fetch else None

        removed, replacement, unpublished, named, unnamed = [str(uuid4()) for _ in range(5)]
        for photo, kind in ((removed, "photo"), (replacement, "video"), (unpublished, "photo")):
            query("INSERT INTO photos (id, media_type) VALUES (%s,%s)", (photo, "video/mp4" if kind == "video" else "image/jpeg"), fetch=False)
        for album, name, cover, photos in (
            (named, "A friend", removed, [removed, replacement]), (unnamed, None, unpublished, [unpublished]),
        ):
            query("""
                INSERT INTO ugreen_people_albums (album_id, source_key, display_name, photo_count, cover_photo_id)
                VALUES (%s,%s,%s,%s,%s)""", (album, album, name, len(photos), cover), fetch=False)
            for photo in photos:
                query("INSERT INTO ugreen_people_photos (album_id, photo_id) VALUES (%s,%s)", (album, photo), fetch=False)
        query("INSERT INTO ugreen_people_mismatches (album_id, photo_id) VALUES (%s,%s)", (named, removed), fetch=False)

        key = f"thumbnails/v1/{replacement}.jpg"
        query("INSERT INTO r2_thumbnail_objects (bucket, object_key) VALUES (%s,%s)", ("test-bucket", key), fetch=False)
        monkeypatch.setenv("KINDRED_R2_BUCKET", "test-bucket")
        monkeypatch.setattr(main, "validate_session", lambda token: {"role": token})
        monkeypatch.setattr(main, "db_query", query)
        storage = Mock()
        storage.generate_presigned_url.return_value = "https://test.example/cover.jpg"
        monkeypatch.setattr("r2_thumbnails.storage", lambda: (storage, "test-bucket"))
        client = TestClient(app.app)
        headers = {"X-Session-Token": "member"}
        path = "/ugreen/people"
        assert client.get(f"{path}?signed_thumbnails=true").status_code == 401

        response = client.get(f"{path}?signed_thumbnails=true", headers=headers)
        assert "no-store" in response.headers["cache-control"]
        assert response.json()["albums"] == [{
            "album_id": named, "display_name": "A friend", "photo_count": 1,
            "cover_photo_id": replacement, "cover_media_kind": "video", "thumbnail_url": "https://test.example/cover.jpg",
        }]
        assert storage.generate_presigned_url.call_args.kwargs["Params"]["Key"] == key
        assert "thumbnail_url" not in client.get(path, headers=headers).json()["albums"][0]

        profile = client.get(f"{path}/{named}?signed_thumbnails=true", headers=headers)
        assert "no-store" in profile.headers["cache-control"]
        assert profile.json()["cover_photo_id"] == replacement
        assert profile.json()["thumbnail_url"] == "https://test.example/cover.jpg"
        assert "thumbnail_object_key" not in profile.json()
        unnamed_profile = client.get(f"{path}/{unnamed}?signed_thumbnails=true", headers=headers).json()
        assert unnamed_profile["cover_photo_id"] == unpublished
        assert "thumbnail_url" not in unnamed_profile
        assert "thumbnail_object_key" not in unnamed_profile
        storage.head_object.assert_not_called()
        assert storage.generate_presigned_url.call_count == 2

        rename = f"{path}/{unnamed}/name"
        body = {"display_name": "  Noor   Rahman  "}
        assert client.put(rename, json=body).status_code == 401
        assert client.put(rename, headers=headers, json=body).status_code == 403
        admin = {"X-Session-Token": "admin"}
        visibility = f"{path}/{unnamed}/hidden"
        assert client.put(visibility, headers=headers, json={"hidden": True}).status_code == 403
        assert client.put(visibility, headers=admin, json={"hidden": True}).json() == {"hidden_from_unnamed": True}
        assert client.get(f"{path}?name_state=unnamed", headers=headers).json()["albums"] == []
        assert client.get(f"{path}?name_state=hidden", headers=headers).status_code == 403
        hidden = client.get(f"{path}?name_state=hidden", headers=admin).json()["albums"]
        assert [person["album_id"] for person in hidden] == [unnamed]
        photos = client.get(f"{path}/{unnamed}/photos", headers=headers).json()["photos"]
        assert [photo["photo_id"] for photo in photos] == [unpublished]
        assert client.put(visibility, headers=admin, json={"hidden": False}).json() == {"hidden_from_unnamed": False}
        assert [person["album_id"] for person in client.get(f"{path}?name_state=unnamed", headers=headers).json()["albums"]] == [unnamed]
        assert client.put(visibility, headers=admin, json={"hidden": True}).status_code == 200
        assert client.put(rename, headers=admin, json={"display_name": " "}).status_code == 422
        assert client.put(rename, headers=admin, json=body).json() == {"display_name": "Noor Rahman"}

        from sync_ugreen_people import publish

        with connection.cursor() as cur:
            cur.execute("""
                CREATE TEMP TABLE ugreen_next_people (album_id UUID, photo_id UUID, display_name TEXT, is_cover BOOLEAN)
            """)
            cur.execute("INSERT INTO ugreen_next_people VALUES (%s,%s,NULL,TRUE)", (unnamed, unpublished))
            publish(cur, unnamed)
        profile = client.get(f"{path}/{unnamed}", headers=headers).json()
        assert profile["display_name"] == "Noor Rahman"
        assert profile["hidden_from_unnamed"] is False
        assert client.get(f"{path}?name_state=hidden", headers=admin).json()["albums"] == []
        search = client.get(path, headers=headers, params={"q": "noor", "name_state": "named"}).json()
        assert [person["album_id"] for person in search["albums"]] == [unnamed]
        assert client.get(f"{path}?name_state=unnamed", headers=headers).json()["albums"] == []

    finally:
        connection.rollback()
        connection.close()


def test_catalog_role_can_save_only_the_people_fields_it_edits():
    dsn = os.environ.get("SUNDAYROLL_MEDIA_TEST_DATABASE")
    if not dsn:
        pytest.skip("Set SUNDAYROLL_MEDIA_TEST_DATABASE to a disposable pgvector database")
    from db_migrations import MIGRATIONS_DIR
    from ugreen_people import set_person_hidden, set_person_name

    apply_migrations(dsn)
    connection = psycopg2.connect(dsn, cursor_factory=RealDictCursor)
    try:
        def query(sql, params=(), *, fetch=True):
            with connection.cursor() as cur:
                cur.execute(sql, params)
                return [dict(row) for row in cur.fetchall()] if fetch else None

        roles = query("SELECT 1 FROM pg_roles WHERE rolname = 'kindred_catalog_api'")
        if not roles:
            query("CREATE ROLE kindred_catalog_api NOLOGIN", fetch=False)
        query("GRANT SELECT ON ugreen_people_albums TO kindred_catalog_api", fetch=False)
        migration = MIGRATIONS_DIR / "050_catalog_people_edit_permissions.sql"
        query(migration.read_text(encoding="utf-8"), fetch=False)
        album = str(uuid4())
        query("INSERT INTO ugreen_people_albums (album_id, source_key, photo_count) VALUES (%s,'fixture',1)",
              (album,), fetch=False)
        query("SET LOCAL ROLE kindred_catalog_api", fetch=False)
        assert set_person_hidden(query, album, True) == {"hidden_from_unnamed": True}
        assert set_person_hidden(query, album, False) == {"hidden_from_unnamed": False}
        assert set_person_name(query, album, "Noor Rahman") == {"display_name": "Noor Rahman"}
        assert query("""
            SELECT
                has_column_privilege(current_user, 'ugreen_people_albums', 'cover_photo_id', 'UPDATE') AS cover,
                has_column_privilege(current_user, 'ugreen_people_albums', 'photo_count', 'UPDATE') AS count,
                has_table_privilege(current_user, 'ugreen_people_albums', 'DELETE') AS delete
        """) == [{"cover": False, "count": False, "delete": False}]
    finally:
        connection.rollback()
        connection.close()
