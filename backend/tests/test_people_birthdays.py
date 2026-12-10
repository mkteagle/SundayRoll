import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import app
import main


class BirthdayRouteTests(unittest.TestCase):
    path = "/ugreen/people/8056f5a8-23b5-4822-b9ce-dac2063f7655"
    admin = {"X-Session-Token": "admin"}
    member = {"X-Session-Token": "member"}

    def setUp(self):
        self.client = TestClient(app.app)
        sessions = patch.object(main, "validate_session", lambda token: {"role": token})
        self.addCleanup(sessions.stop)
        sessions.start()

    def test_profile_requires_sign_in_and_allows_members_to_read(self):
        profile = {"display_name": "Sam", "birthday": {"month": 7, "day": 5}}
        with patch("ugreen_people.person_profile", return_value=profile):
            self.assertEqual(self.client.get(self.path).status_code, 401)
            self.assertEqual(self.client.get(self.path, headers=self.member).json(), profile)

    def test_only_admins_can_write_and_the_year_can_be_omitted(self):
        birthday = {"month": 2, "day": 29}
        profile = {"display_name": "Sam", "birthday": birthday}
        with patch("ugreen_people.set_person_birthday", return_value=profile) as save:
            endpoint = self.path + "/birthday"
            self.assertEqual(self.client.put(endpoint, headers=self.member, json={"birthday": birthday}).status_code, 403)
            response = self.client.put(endpoint, headers=self.admin, json={"birthday": birthday})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), profile)
            save.assert_called_once_with(main.db_query, self.path.rsplit("/", 1)[1], 2, 29, None)

    def test_birth_year_is_saved_with_the_month_and_day(self):
        birthday = {"month": 10, "day": 4, "year": 2013}
        profile = {"display_name": "Sam", "birthday": birthday}
        with patch("ugreen_people.set_person_birthday", return_value=profile) as save:
            response = self.client.put(self.path + "/birthday", headers=self.admin, json={"birthday": birthday})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), profile)
            save.assert_called_once_with(main.db_query, self.path.rsplit("/", 1)[1], 10, 4, 2013)

    def test_invalid_dates_do_not_change_the_person(self):
        with patch("ugreen_people.set_person_birthday") as save:
            invalid = (
                {"month": 2, "day": 30}, {"month": 13, "day": 1}, {"month": True, "day": 1},
                {"month": 2, "day": 29, "year": 2013}, {"month": 2, "day": 29, "year": 1900},
                {"month": 10, "day": 4, "year": 0}, {"month": 10, "day": 4, "year": "2013"},
            )
            for birthday in invalid:
                response = self.client.put(self.path + "/birthday", headers=self.admin, json={"birthday": birthday})
                self.assertEqual(response.status_code, 422)
            save.assert_not_called()

    def test_update_can_clear_a_birthday_and_rejects_missing_or_unnamed_people(self):
        with patch("ugreen_people.set_person_birthday", return_value={"display_name": "Sam", "birthday": None}) as save:
            response = self.client.put(self.path + "/birthday", headers=self.admin, json={"birthday": None})
            self.assertEqual(response.status_code, 200)
            self.assertIsNone(response.json()["birthday"])
            save.assert_called_once_with(main.db_query, self.path.rsplit("/", 1)[1], None, None, None)
        with patch("ugreen_people.set_person_birthday", return_value=None):
            response = self.client.put(self.path + "/birthday", headers=self.admin, json={"birthday": None})
            self.assertEqual(response.status_code, 404)
