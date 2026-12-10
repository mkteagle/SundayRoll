from unittest import TestCase
from unittest.mock import Mock

from fastapi import HTTPException

import passkey_auth


class PasskeyAuthTests(TestCase):
    def test_passkeys_are_bound_to_an_exact_origin_and_host(self):
        configured = "https://kindred.example"
        self.assertEqual(passkey_auth.relying_party(configured, configured), (configured, "kindred.example"))
        for origin in ("https://other.kindred.example", "http://kindred.example", "https://kindred.example:3000"):
            with self.assertRaises(HTTPException):
                passkey_auth.relying_party(configured, origin)

    def test_second_origin_has_its_own_relying_party_during_a_domain_move(self):
        legacy = "https://www.kindred.example"
        current = "https://sunday.example"
        self.assertEqual(passkey_auth.relying_party(legacy, current, (current,)), (current, "sunday.example"))
        self.assertEqual(passkey_auth.relying_party(legacy, legacy, (current,)), (legacy, "www.kindred.example"))
        with self.assertRaises(HTTPException):
            passkey_auth.relying_party(legacy, "https://api.sunday.example", (current,))

    def test_old_passkey_id_can_only_be_requested_from_the_new_host(self):
        legacy = "https://www.kindredphotos.app"
        current = "https://sundayroll.app"
        self.assertEqual(
            passkey_auth.relying_party(legacy, current, (current,), legacy=True),
            (current, "www.kindredphotos.app"),
        )
        for origin in (legacy, "https://other.example"):
            with self.assertRaises(HTTPException):
                passkey_auth.relying_party(legacy, origin, (current,), legacy=True)

    def test_registration_challenge_is_consumed_with_origin_and_user(self):
        query = Mock(return_value=[{"challenge": memoryview(b"fixture")}])
        origin = "https://kindred.example"
        user_id = "00000000-0000-4000-8000-000000000001"
        self.assertEqual(passkey_auth.take_challenge(query, "flow", "register", origin, user_id), b"fixture")
        sql, params = query.call_args.args
        self.assertIn("DELETE FROM passkey_challenges", sql)
        self.assertIn("expires_at > now()", sql)
        self.assertIn("RETURNING challenge", sql)
        self.assertEqual(params, ("flow", "register", origin, user_id))

    def test_expired_or_replayed_challenge_is_rejected(self):
        with self.assertRaises(HTTPException) as failed:
            passkey_auth.take_challenge(Mock(return_value=[]), "flow", "login", "https://kindred.example")
        self.assertEqual(failed.exception.status_code, 400)
