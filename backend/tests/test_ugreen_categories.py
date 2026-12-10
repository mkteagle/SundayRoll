import sqlite3
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import app
import main
import search_api
from ugreen_categories import list_categories


class UgreenCategoryTests(unittest.TestCase):
    def test_animals_only_lists_imported_animal_labels(self):
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        connection.row_factory = sqlite3.Row
        connection.execute("CREATE TABLE ugreen_category_photos (source_label TEXT, photo_id TEXT)")
        connection.executemany("INSERT INTO ugreen_category_photos VALUES (?, ?)", [
            ("狗", "photo-1"), ("狗", "photo-2"), ("猫", "photo-3"),
            ("海边", "photo-4"), ("二维码", "photo-5"),
        ])

        def query(sql, params):
            labels, included = params
            placeholders = ", ".join("?" for _ in labels)
            sql = sql.replace("photo_id::text", "photo_id")
            sql = sql.replace("= ANY(%s)", f"IN ({placeholders})").replace("%s", "?")
            return [dict(row) for row in connection.execute(sql, (*labels, included))]

        self.assertEqual(list_categories(query, "animals"), [
            {"source_label": "狗", "photo_count": 2, "cover_photo_id": "photo-1", "name": "Dogs"},
            {"source_label": "猫", "photo_count": 1, "cover_photo_id": "photo-3", "name": "Cats"},
        ])
        self.assertEqual({row["name"] for row in list_categories(query, "objects")}, {"Dogs", "Cats", "QR codes"})
        self.assertEqual([row["name"] for row in list_categories(query, "scenes")], ["Beach"])

    def test_animals_api_requires_an_account_and_requests_the_ugreen_group(self):
        client = TestClient(app.app)
        with patch.object(main, "validate_session", return_value={"role": "member"}), \
             patch("ugreen_categories.list_categories", return_value=[]) as categories:
            path = "/ugreen/categories?group=animals"
            self.assertEqual(client.get(path).status_code, 401)
            response = client.get(path, headers={"X-Session-Token": "member"})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), {"categories": []})
            categories.assert_called_once_with(main.db_query, "animals")

    def test_legacy_pet_browse_and_search_do_not_read_detections(self):
        client = TestClient(main.app)
        headers = {"X-Session-Token": "member"}
        with patch.object(main, "validate_session", return_value={"role": "member"}), \
             patch.object(main, "db_query") as query:
            self.assertEqual(client.get("/clusters/pets/summary", headers=headers).json()["clusters"], [])
            self.assertEqual(client.get("/clusters/named?category=pets", headers=headers).json()["clusters"], [])
            self.assertEqual(client.get("/clusters/pets/stale-id", headers=headers).status_code, 404)
            query.assert_not_called()
        clauses, params = search_api.Facets(cluster_id="stale-id", category="pets").where()
        self.assertIn("FALSE", clauses)
        self.assertNotIn("stale-id", params)
