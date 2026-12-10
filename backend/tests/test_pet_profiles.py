import os
from contextlib import closing
from unittest.mock import patch
from uuid import uuid4

import psycopg2
import pytest
from fastapi.testclient import TestClient

from app import app
from db_migrations import apply_migrations


@pytest.fixture
def pet_catalog():
    database_url = os.environ.get("PET_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("A dedicated PostgreSQL test database with pgvector is required")

    apply_migrations(database_url)
    first, second, other = (str(uuid4()) for _ in range(3))
    pet_ids = [str(uuid4()) for _ in range(3)]
    with closing(psycopg2.connect(database_url)) as connection:
        with connection, connection.cursor() as cursor:
            cursor.executemany("INSERT INTO photos (id, title) VALUES (%s, %s)",
                               [(first, "First dog"), (second, "Second dog"), (other, "Receipt")])
            cursor.executemany("""
                INSERT INTO ugreen_category_photos (source_key, source_label, photo_id)
                VALUES (%s, %s, %s)
            """, [("dog", "狗", first), ("dog", "狗", second), ("receipt", "收据", other)])

        def connect():
            scoped = psycopg2.connect(database_url)
            with scoped, scoped.cursor() as cursor:
                cursor.execute("SET ROLE kindred_catalog_api")
            return scoped

        def account(token):
            return {"role": token} if token in {"admin", "member"} else None

        try:
            with patch("main.get_db", connect), patch("main.validate_session", account):
                yield TestClient(app), connection, first, second, other, pet_ids
        finally:
            with connection, connection.cursor() as cursor:
                cursor.execute("DELETE FROM pet_profiles WHERE id = ANY(%s::uuid[])", (pet_ids,))
                cursor.execute("DELETE FROM photos WHERE id = ANY(%s::uuid[])", ([first, second, other],))


def test_confirmed_pets_use_only_ugreen_animals_and_survive_rescans(pet_catalog):
    client, connection, first, second, other, (pet_id, another_pet, invalid_pet) = pet_catalog
    admin = {"X-Session-Token": "admin"}
    member = {"X-Session-Token": "member"}
    create = {"id": pet_id, "name": "  Pepper  ", "photo_ids": [first, first]}
    endpoint = f"/ugreen/pets/{pet_id}"
    gallery = f"{endpoint}/photos"

    assert client.get("/ugreen/pets").status_code == 401
    assert client.post("/ugreen/pets", json=create, headers=member).status_code == 403
    assert client.post("/ugreen/pets", headers=admin, json={
        "id": invalid_pet, "name": "Invalid", "photo_ids": [first, other],
    }).status_code == 422
    assert client.get(f"/ugreen/pets/{invalid_pet}/photos", headers=member).status_code == 404

    result = client.post("/ugreen/pets", json=create, headers=admin)
    assert result.status_code == 201, result.text
    assert result.json() == {"id": pet_id, "name": "Pepper", "photo_count": 1, "cover_photo_id": first}

    assert client.put(gallery, json={"add": [second, other]}, headers=admin).status_code == 422
    result = client.put(gallery, json={"add": [second]}, headers=admin)
    assert result.status_code == 200, result.text
    assert result.json()["photo_count"] == 2

    page = client.get(gallery, params={"limit": 1}, headers=member).json()
    more = client.get(gallery, params={"limit": 1, "cursor": page["next_cursor"]}, headers=member).json()
    assert [row["photo_id"] for row in page["photos"] + more["photos"]] == sorted([first, second])
    assert more["next_cursor"] is None

    # Two pets can be present in the same photo.
    assert client.post("/ugreen/pets", json={
        "id": another_pet, "name": "Clover", "photo_ids": [first],
    }, headers=admin).status_code == 201
    with connection, connection.cursor() as cursor:
        cursor.execute("DELETE FROM ugreen_category_photos WHERE photo_id = %s", (first,))
    assert client.patch(endpoint, json={"name": "Pep"}, headers=member).status_code == 403
    assert client.put(gallery, json={"remove": [first]}, headers=member).status_code == 403
    assert client.patch(endpoint, json={"name": "Pep"}, headers=admin).json()["name"] == "Pep"
    assert client.post("/ugreen/pets", json=create, headers=admin).json()["name"] == "Pep"
    assert client.put(gallery, json={"add": [first]}, headers=admin).json()["photo_count"] == 2
    assert client.put(gallery, json={"add": [first], "remove": [first]}, headers=admin).status_code == 422
    assert client.put(gallery, json={"remove": [first]}, headers=admin).json()["photo_count"] == 1
    assert client.post("/ugreen/pets", json=create, headers=admin).json()["photo_count"] == 1

    pets = {pet["id"]: pet for pet in client.get("/ugreen/pets", headers=member).json()["pets"]}
    assert pets[pet_id]["cover_photo_id"] == second
    assert pets[another_pet]["cover_photo_id"] == first
    with connection, connection.cursor() as cursor:
        cursor.execute("SELECT 1 FROM photos WHERE id = %s", (first,))
        assert cursor.fetchone() == (1,)
