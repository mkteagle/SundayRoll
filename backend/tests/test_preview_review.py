from fastapi.testclient import TestClient

import main


def test_preview_failure_list_requires_admin_and_paginates_without_completed_files(monkeypatch):
    first = "12345678-1234-1234-1234-123456789abc"
    second = "12345678-1234-1234-1234-123456789abd"
    rows = [{"photo_id": photo_id, "relative_path": "Album/example.jpg", "reason": "Unreadable image"}
            for photo_id in (first, second)]

    def query(sql, params):
        assert "preview_ready_at IS NULL AND preview_error IS NOT NULL" in sql
        if params == (first, 2):
            assert "photo_id > %s::uuid" in sql
            return rows[1:]
        assert params == (2,)
        return rows

    monkeypatch.setattr(main, "db_query", query)
    monkeypatch.setattr(main, "validate_session", lambda token: {"role": token})
    client = TestClient(main.app)
    url = "/pipelines/preview-failures?limit=1"
    assert client.get(url, headers={"X-Session-Token": "member"}).status_code == 403
    admin = {"X-Session-Token": "admin"}
    assert client.get(url, headers=admin).json() == {"failures": rows[:1], "next_cursor": first}
    assert client.get(f"{url}&after={first}", headers=admin).json() == {"failures": rows[1:], "next_cursor": None}
