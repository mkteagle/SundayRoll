"""Browser-approved Apple TV sessions. The visible code can only approve a request."""

from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import secrets
from urllib.parse import urlsplit, urlunsplit

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from psycopg2.extras import RealDictCursor
from pydantic import BaseModel, Field

import pairing

DEVICE_PATH = "/auth/tv/device"
TOKEN_PATH = "/auth/tv/token"
PUBLIC_TV_AUTH_PATHS = {DEVICE_PATH, TOKEN_PATH}
POLL_SECONDS = 5
NO_STORE = {"Cache-Control": "no-store"}


class Approval(BaseModel):
    user_code: str = Field(max_length=24)


class Poll(BaseModel):
    device_code: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")


def verification_url(web_url: str) -> str:
    origin = urlsplit(web_url)
    if (not origin.hostname or origin.username or origin.password or origin.query
            or origin.fragment or (origin.scheme != "https" and not (
                origin.scheme == "http" and origin.hostname in {"localhost", "127.0.0.1", "::1"}))):
        raise HTTPException(503, "The server needs a public HTTPS web address", headers=NO_STORE)
    return urlunsplit((origin.scheme, origin.netloc, f"{origin.path.rstrip('/')}/activate", "", ""))


def device_hash(code: str) -> str:
    return hashlib.sha256(code.encode("ascii")).hexdigest()


def attempt_allowed(query, scope: str, subject: str, maximum: int) -> bool:
    return bool(query(
        """
        INSERT INTO tv_device_rate_limits (scope, subject, bucket)
        VALUES (%s, %s, date_bin('10 minutes', now(), '2020-01-01'::timestamptz))
        ON CONFLICT (scope, subject, bucket) DO UPDATE SET attempts = tv_device_rate_limits.attempts + 1
        WHERE tv_device_rate_limits.attempts < %s
        RETURNING attempts
        """,
        (scope, subject, maximum),
    ))


def device_auth_router(get_db, db_query, get_current_user, create_session, public_web_url: str):
    router = APIRouter()

    @contextmanager
    def transaction():
        with closing(get_db()) as connection, connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
            yield cursor

    @router.post(DEVICE_PATH, status_code=201)
    def start(request: Request, response: Response):
        url = verification_url(public_web_url)
        address = request.client.host if request.client else "unknown"
        if not attempt_allowed(db_query, "start", address, 30):
            raise HTTPException(429, "Too many codes requested. Try again shortly.", headers=NO_STORE)
        with transaction() as cursor:
            cursor.execute("DELETE FROM tv_device_authorizations WHERE expires_at <= now()")
            cursor.execute("DELETE FROM tv_device_rate_limits WHERE bucket < now() - interval '20 minutes'")
            for _ in range(3):
                code, code_hash = pairing.mint_code()
                device_code = secrets.token_urlsafe(32)
                cursor.execute(
                    """
                    INSERT INTO tv_device_authorizations (device_hash, user_code_hash, expires_at)
                    VALUES (%s, %s, now() + %s * interval '1 second')
                    ON CONFLICT DO NOTHING RETURNING device_hash
                    """,
                    (device_hash(device_code), code_hash, pairing.TTL_SECONDS),
                )
                if cursor.fetchone():
                    break
            else:
                raise HTTPException(503, "Could not reserve a TV code", headers=NO_STORE)
        response.headers.update(NO_STORE)
        return {
            "device_code": device_code,
            "user_code": pairing.format_code(code),
            "verification_uri": url,
            "expires_in": pairing.TTL_SECONDS,
            "interval": POLL_SECONDS,
        }

    @router.post("/auth/tv/approve")
    def approve(body: Approval, response: Response, user=Depends(get_current_user)):
        user_id = user.get("user_id")
        if not user_id or user.get("auth_method") != "session":
            raise HTTPException(403, "Sign in to your household to approve Apple TV", headers=NO_STORE)
        if not attempt_allowed(db_query, "approve", user_id, 10):
            raise HTTPException(429, "Too many code attempts. Try again shortly.", headers=NO_STORE)
        code = body.user_code.strip().upper()
        if (len(pairing.normalise(code)) != pairing.CODE_LENGTH
                or any(ch not in pairing.ALPHABET + " -" for ch in code)):
            raise HTTPException(404, "That TV code is invalid, expired, or already approved.", headers=NO_STORE)
        rows = db_query(
            """
            UPDATE tv_device_authorizations SET approved_user_id = %s
            WHERE user_code_hash = %s AND expires_at > now() AND approved_user_id IS NULL
            RETURNING approved_user_id
            """,
            (user_id, pairing.hash_code(code)),
        )
        if not rows:
            raise HTTPException(404, "That TV code is invalid, expired, or already approved.", headers=NO_STORE)
        response.headers.update(NO_STORE)
        return {"approved": True}

    @router.post(TOKEN_PATH)
    def poll(body: Poll, response: Response):
        hashed = device_hash(body.device_code)
        response.headers.update(NO_STORE)
        with transaction() as cursor:
            cursor.execute(
                """
                SELECT approved_user_id, session_id, next_poll_at
                FROM tv_device_authorizations WHERE device_hash = %s AND expires_at > now()
                FOR UPDATE
                """,
                (hashed,),
            )
            row = cursor.fetchone()
            if row is None:
                raise HTTPException(410, "expired_token", headers=NO_STORE)
            user_id = row["approved_user_id"]
            if user_id is None:
                if row["next_poll_at"] > datetime.now(timezone.utc):
                    raise HTTPException(429, "slow_down", headers={**NO_STORE, "Retry-After": str(POLL_SECONDS)})
                cursor.execute(
                    "UPDATE tv_device_authorizations SET next_poll_at = now() + %s * interval '1 second' WHERE device_hash = %s",
                    (POLL_SECONDS, hashed),
                )
                return {"status": "pending"}

            if row["session_id"] is None:
                def query(sql, params, fetch=True):
                    cursor.execute(sql, params)
                    return cursor.fetchall() if fetch else None

                grant = create_session(str(user_id), query=query)
                cursor.execute(
                    """
                    UPDATE tv_device_authorizations SET session_id = (SELECT id FROM sessions WHERE token = %s)
                    WHERE device_hash = %s
                    """,
                    (grant["token"], hashed),
                )
            cursor.execute(
                """
                SELECT s.token, s.expires_at, u.id, u.username, u.display_name
                FROM tv_device_authorizations t JOIN sessions s ON s.id = t.session_id
                JOIN users u ON u.id = s.user_id WHERE t.device_hash = %s
                """,
                (hashed,),
            )
            session = cursor.fetchone()
        return {
            "status": "authorized",
            "session": {"token": session["token"], "expires_at": session["expires_at"].isoformat()},
            "user": {key: str(session[key]) for key in ("id", "username", "display_name")},
        }

    return router
