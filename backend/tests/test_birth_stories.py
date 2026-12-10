import unittest
from datetime import date
from unittest.mock import patch

from fastapi.testclient import TestClient

import app
import main


class BirthStoryRouteTests(unittest.TestCase):
    person = "8056f5a8-23b5-4822-b9ce-dac2063f7655"
    pregnancy_photo = "0956f5a8-23b5-4822-b9ce-dac2063f7655"
    path = f"/ugreen/people/{person}/birth-story"
    admin = {"X-Session-Token": "admin"}
    member = {"X-Session-Token": "member"}

    def setUp(self):
        self.client = TestClient(app.app)
        sessions = patch.object(main, "validate_session", lambda token: {"role": token, "user_id": None})
        self.addCleanup(sessions.stop)
        sessions.start()

    def test_admins_can_save_a_range_before_birth(self):
        body = {"start_date": "2013-01-04", "end_date": "2013-11-04"}
        with patch("birth_stories.save_story", return_value=body) as save:
            self.assertEqual(self.client.put(self.path, headers=self.member, json=body).status_code, 403)
            self.assertEqual(self.client.put(self.path, headers=self.admin, json=body).json(), body)
            save.assert_called_once_with(main.db_query, self.person, date(2013, 1, 4), date(2013, 11, 4))

    def test_reversed_date_range_is_rejected(self):
        with patch("birth_stories.save_story") as save:
            response = self.client.put(self.path, headers=self.admin,
                json={"start_date": "2013-11-04", "end_date": "2013-01-04"})
            self.assertEqual(response.status_code, 422)
            save.assert_not_called()

    def test_only_started_stories_are_visible_to_members(self):
        profile = {"display_name": "Sam", "birth_date": "2013-10-04", "start_date": None, "end_date": None}
        with patch("birth_stories.get_story", return_value=profile):
            self.assertEqual(self.client.get(self.path).status_code, 401)
            self.assertEqual(self.client.get(self.path, headers=self.member).status_code, 404)
            self.assertEqual(self.client.get(self.path, headers=self.admin).json(), profile)
            profile.update(start_date="2013-01-04", end_date="2013-11-04")
            self.assertEqual(self.client.get(self.path, headers=self.member).json(), profile)

    def test_picker_adds_existing_photo_ids_and_removes_only_story_membership(self):
        endpoint = self.path + "/photos"
        body = {"action": "add", "photo_ids": [self.pregnancy_photo, self.pregnancy_photo]}
        with patch("birth_stories.add_photos", return_value={"found": True, "available": 1, "changed": 1}) as add:
            self.assertEqual(self.client.put(endpoint, headers=self.member, json=body).status_code, 403)
            self.assertEqual(self.client.put(endpoint, headers=self.admin, json=body).json(), {"changed": 1})
            add.assert_called_once_with(main.db_query, self.person, [self.pregnancy_photo])
        with patch("birth_stories.remove_photos", return_value={"found": True, "changed": 1}) as remove:
            self.assertEqual(self.client.put(endpoint, headers=self.admin,
                json={**body, "action": "remove"}).json(), {"changed": 1})
            remove.assert_called_once_with(main.db_query, self.person, [self.pregnancy_photo])

    def test_story_reads_curated_photos_in_capture_order_without_a_birth_date_filter(self):
        result = {"photos": [{"photo_id": self.pregnancy_photo, "date_taken": "2013-06-01"}], "next_cursor": None}
        with patch("library_api.gallery", return_value=result) as gallery:
            response = self.client.get(self.path + "/photos", headers=self.member)
            self.assertEqual(response.json(), result)
            self.assertEqual(gallery.call_args.args[1], "oldest")
            self.assertEqual(gallery.call_args.kwargs["birth_story_person"], self.person)
            self.assertNotIn("date_from", gallery.call_args.kwargs)
