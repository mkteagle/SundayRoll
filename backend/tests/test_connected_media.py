"""Connected app boundaries using a disposable PostgreSQL database when configured."""

from datetime import datetime, timezone
import os
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

import connected_media

BASE = "/connected-media"
CALLBACK = "https://family.example/api/sundayroll/callback"
VERIFIER = "abcdefghijklmnopqrstuvwxyz.-_~ABCDEFGHIJKLM"
VIDEO = bytes(range(128))


def test_registered_redirect_and_pkce():
    assert connected_media.registered_redirect(CALLBACK) == CALLBACK
    for invalid in ("http://family.example/path", "https://a@family.example/path", "https://family.example/path?x=1",
                    "https://family.example/path#bad", "https://family.example\\path", "https:///path"):
        assert not connected_media.registered_redirect(invalid)
    assert connected_media.challenge_for("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == (
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")


def test_public_routes_have_no_generic_bypass():
    for method, path in [("POST", "/token"), ("GET", "/media"), ("HEAD", f"/media/{uuid4()}/content"),
                         ("POST", f"/media/{uuid4()}/ticket")]:
        assert connected_media.is_public(method, BASE + path)
    for method, path in [("POST", "/consent"), ("GET", "/albums"), ("GET", "/connections"),
                         ("PUT", "/media"), ("POST", f"/media/{uuid4()}/content"), ("GET", "/media/../content")]:
        assert not connected_media.is_public(method, BASE + path)


@pytest.fixture
def library(monkeypatch, tmp_path):
    dsn = os.environ.get("SUNDAYROLL_MEDIA_TEST_DATABASE")
    if not dsn:
        pytest.skip("Set SUNDAYROLL_MEDIA_TEST_DATABASE to a disposable pgvector database")
    import main
    from db_migrations import apply_migrations

    apply_migrations(dsn)
    monkeypatch.setattr(main, "DATABASE_URL", dsn)
    monkeypatch.setattr(main, "APP_REVIEW_READ_ONLY", False)
    monkeypatch.setattr(main, "PHOTO_STORAGE_ROOT", str(tmp_path))
    query = main.db_query
    app = FastAPI()
    app.add_middleware(main.AuthMiddleware)
    app.include_router(connected_media.router(main.get_db, query, main.get_current_user, main.get_local_photo,
                                             "https://photos.example", CALLBACK))
    app.add_api_route("/library/photos", lambda: {"household": True}, methods=["GET"])
    owner, member, album, video, image, outsider, remote = (str(uuid4()) for _ in range(7))
    try:
        for user_id, role in [(owner, "admin"), (member, "member")]:
            query("INSERT INTO users (id,username,display_name,role) VALUES (%s,%s,%s,%s)",
                  (user_id, user_id, role, role), fetch=False)
        query("INSERT INTO albums (id,name,slug,created_by) VALUES (%s,'Family',%s,%s)", (album, album, owner),
              fetch=False)
        for photo_id, kind, mime, payload in [
            (video, "video", "video/mp4", VIDEO), (image, "photo", "image/jpeg", b"image"),
            (outsider, "video", "video/mp4", VIDEO), (remote, "video", "video/mp4", VIDEO),
        ]:
            filename = photo_id + (".mp4" if kind == "video" else ".jpg")
            (tmp_path / filename).write_bytes(payload)
            query("INSERT INTO photos (id,title,media_type,original_filename) VALUES (%s,%s,%s,%s)",
                  (photo_id, kind, mime, filename), fetch=False)
            provider = "flickr" if photo_id == remote else "nas"
            query("""INSERT INTO photo_copies (photo_id,provider,provider_key,storage_path,status)
                     VALUES (%s,%s,%s,%s,'available')""", (photo_id, provider, filename, filename), fetch=False)
            if photo_id != outsider:
                query("INSERT INTO album_photos (album_id,photo_id) VALUES (%s,%s)", (album, photo_id), fetch=False)
        with TestClient(app) as client:
            yield {"client": client, "query": query, "album": album, "image": image, "video": video,
                   "outsider": outsider, "remote": remote,
                   "owner": {"X-Session-Token": main.create_session(owner)["token"],
                             "X-SundayRoll-Connection-Action": "1"},
                   "member": {"X-Session-Token": main.create_session(member)["token"],
                              "X-SundayRoll-Connection-Action": "1"}}
    finally:
        query("DELETE FROM albums WHERE id = %s", (album,), fetch=False)
        query("DELETE FROM photos WHERE id::text = ANY(%s)", ([video, image, outsider, remote],), fetch=False)
        query("DELETE FROM household_owners WHERE user_id = %s", (owner,), fetch=False)
        query("DELETE FROM users WHERE id::text = ANY(%s)", ([owner, member],), fetch=False)


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def family_tokens(library):
    client = library["client"]
    approval = {"client_id": "family-vault", "album_id": library["album"], "response_type": "code",
                "scope": "media.read", "state": "origin-state", "redirect_uri": CALLBACK,
                "code_challenge_method": "S256", "code_challenge": connected_media.challenge_for(VERIFIER)}
    assert client.post(BASE + "/consent", json=approval, headers=library["member"]).status_code == 403
    assert client.post(BASE + "/consent", json=approval, headers={
        "X-Session-Token": library["owner"]["X-Session-Token"]}).status_code == 403
    assert client.post(BASE + "/consent", json={**approval, "redirect_uri": CALLBACK + "/other"},
                       headers=library["owner"]).status_code == 400
    denied = client.post(BASE + "/consent", json={**approval, "allow": False}, headers=library["owner"])
    assert parse_qs(urlsplit(denied.json()["redirect_to"]).query) == {"state": ["origin-state"], "error": ["access_denied"]}
    accepted = client.post(BASE + "/consent", json=approval, headers=library["owner"])
    result = parse_qs(urlsplit(accepted.json()["redirect_to"]).query)
    assert result["state"] == ["origin-state"]
    exchange = {"client_id": "family-vault", "grant_type": "authorization_code", "redirect_uri": CALLBACK,
                "code": result["code"][0], "code_verifier": VERIFIER}
    assert client.post(BASE + "/token", data={**exchange, "code_verifier": "z" * 43}).json()["error"] == "invalid_grant"
    assert client.post(BASE + "/token", data={**exchange, "redirect_uri": CALLBACK + "?"}).json()["error"] == "invalid_grant"
    token = client.post(BASE + "/token", data=exchange)
    assert token.is_success, token.text
    assert token.headers["cache-control"] == "private, no-store"
    assert client.post(BASE + "/token", data=exchange).json() == {"error": "invalid_grant"}
    return token.json()


def test_family_vault_album_pagination_and_video_ranges(library):
    client = library["client"]
    owner = library["owner"]
    token = family_tokens(library)
    headers = auth(token["access_token"])
    assert client.get("/library/photos", headers=headers).status_code == 401
    assert client.get(BASE + "/media", headers=owner).status_code == 401
    assert client.get(BASE + "/media?access_token=" + token["access_token"]).status_code == 401
    assert client.get(BASE + "/albums?q=family", headers=owner).json()["items"] == [
        {"id": library["album"], "name": "Family"}]
    first = client.get(BASE + "/media", headers=headers, params={"limit": 1}).json()
    second = client.get(BASE + "/media", headers=headers, params={"limit": 1, "cursor": first["next_cursor"]}).json()
    assert {first["items"][0]["id"], second["items"][0]["id"]} == {library["video"], library["image"]}
    assert second["next_cursor"] is None
    for key in ("outsider", "remote"):
        assert client.get(f"{BASE}/media/{library[key]}/content", headers=headers).status_code == 404
    assert client.get(f"{BASE}/media/{library['image']}/content", headers=headers).content == b"image"
    video = f"{BASE}/media/{library['video']}"
    issued = client.post(video + "/ticket", headers=headers).json()
    path = issued["url"].removeprefix("/api")
    assert client.head(path).headers["accept-ranges"] == "bytes"
    ranged = client.get(path, headers={"Range": "bytes=12-22"})
    assert ranged.status_code == 206
    assert ranged.content == VIDEO[12:23]
    assert ranged.headers["content-range"] == "bytes 12-22/128"
    assert client.get(path.replace("variant=original", "variant=thumb")).status_code == 401

    # Removal from the album invalidates both the signed URL and bearer access.
    query = library["query"]
    query("DELETE FROM album_photos WHERE album_id=%s AND photo_id=%s",
          (library["album"], library["video"]), fetch=False)
    assert client.get(path).status_code == 404
    query("INSERT INTO album_photos (album_id,photo_id) VALUES (%s,%s)",
          (library["album"], library["video"]), fetch=False)
    connection = client.get(BASE + "/connections", headers=owner).json()["connections"][0]
    assert client.delete(f"{BASE}/connections/{connection['id']}", headers=owner).status_code == 204
    assert client.get(path).status_code == 401
    assert client.get(BASE + "/media", headers=headers).status_code == 401


def test_refresh_rotation_reuse_revokes_connection(library):
    client = library["client"]
    tokens = family_tokens(library)
    refresh = {"client_id": "family-vault", "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"]}
    assert client.post(BASE + "/token", data={**refresh, "client_id": "mellow"}).json()["error"] == "invalid_grant"
    rotated = client.post(BASE + "/token", data=refresh).json()
    assert rotated["refresh_token"] != tokens["refresh_token"]
    assert client.get(BASE + "/media", headers=auth(tokens["access_token"])).status_code == 401
    assert client.get(BASE + "/media", headers=auth(rotated["access_token"])).status_code == 200
    assert client.post(BASE + "/token", data=refresh).json()["error"] == "invalid_grant"
    assert client.get(BASE + "/media", headers=auth(rotated["access_token"])).status_code == 401


def test_mellow_approval_is_single_use_and_video_only(library):
    client = library["client"]
    started = client.post(BASE + "/device", data={"client_id": "mellow"}).json()
    assert started["verification_uri"] == "https://photos.example/connect?client_id=mellow"
    assert started["user_code"] not in started["verification_uri"]
    poll = {"client_id": "mellow", "grant_type": connected_media.DEVICE_GRANT, "device_code": started["device_code"]}
    assert client.post(BASE + "/token", data=poll).json() == {"error": "authorization_pending"}
    assert client.post(BASE + "/token", data=poll).json() == {"error": "slow_down"}
    approval = {"client_id": "mellow", "album_id": library["album"], "user_code": started["user_code"]}
    assert client.post(BASE + "/consent", json=approval, headers=library["owner"]).json() == {"approved": True}
    assert client.post(BASE + "/consent", json=approval, headers=library["owner"]).status_code == 404
    library["query"]("UPDATE connected_media_exchanges SET next_poll_at = %s WHERE proof_hash = %s",
                     (datetime.now(timezone.utc), connected_media.digest(started["device_code"])), fetch=False)
    granted = client.post(BASE + "/token", data=poll).json()
    assert granted["scope"] == "videos.read"
    assert client.post(BASE + "/token", data=poll).json() == {"error": "expired_token"}
    headers = auth(granted["access_token"])
    items = client.get(BASE + "/media", headers=headers).json()["items"]
    assert [item["id"] for item in items] == [library["video"]]
    assert client.get(BASE + "/media?kind=photo", headers=headers).status_code == 403
    assert client.post(f"{BASE}/media/{library['image']}/ticket", headers=headers).status_code == 404
