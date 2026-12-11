"""Read-only OAuth connections. No connection credential can create a household session."""

import base64
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import hmac
import re
import secrets
from typing import Literal
from urllib.parse import parse_qsl, urlencode, urlsplit
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse, Response
from psycopg2.extras import RealDictCursor
from pydantic import BaseModel, Field

from device_auth import attempt_allowed, verification_url
import pairing

PREFIX = "/connected-media"
PUBLIC_ROUTES = {
    ("POST", f"{PREFIX}/device"),
    ("POST", f"{PREFIX}/token"),
    ("GET", f"{PREFIX}/media"),
}
PUBLIC_CONTENT = re.compile(rf"^{PREFIX}/media/[a-f0-9-]{{36}}/(?:content|ticket)$")
DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"
POLL_SECONDS = 5
EXCHANGE_SECONDS = 600
ACCESS_SECONDS = 3600
TICKET_SECONDS = 14400
PRIVATE = {"Cache-Control": "private, no-store", "Pragma": "no-cache", "Referrer-Policy": "no-referrer",
           "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"}
MEDIA_VARIANT = Literal["thumb", "preview", "original"]
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
VERIFIER = re.compile(r"[A-Za-z0-9._~-]{43,128}")
SCOPE = {"family-vault": "media.read", "mellow": "videos.read"}

LIVE_GRANT = """
    FROM connected_media_grants g JOIN users u ON u.id = g.user_id
    WHERE g.expires_at > now() AND u.role = 'admin'
"""
NAS_MEDIA = """
    p.media_kind IN ('photo', 'video')
    AND EXISTS (SELECT 1 FROM photo_copies pc WHERE pc.photo_id = p.id
                AND pc.provider = 'nas' AND pc.status = 'available')
"""


def is_public(method, path):
    return (method, path) in PUBLIC_ROUTES or (
        (method in {"GET", "HEAD"} and path.endswith("/content")
         or method == "POST" and path.endswith("/ticket"))
        and PUBLIC_CONTENT.fullmatch(path) is not None
    )


def digest(value):
    return hashlib.sha256(value.encode("ascii")).hexdigest()


def challenge_for(verifier):
    return base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode().rstrip("=")


def registered_redirect(value):
    try:
        url = urlsplit(value)
        if (url.scheme == "https" and url.hostname and not url.username and not url.password
                and url.path.startswith("/") and not url.query and not url.fragment
                and not re.search(r"[\\\x00-\x20\x7f]", value)):
            return value
    except ValueError:
        pass
    return ""


def oauth_error(error, **headers):
    return JSONResponse({"error": error}, 400, headers={**PRIVATE, **headers})


class Consent(BaseModel):
    client_id: Literal["family-vault", "mellow"]
    album_id: UUID | None = None
    user_code: str = Field(default="", max_length=24)
    redirect_uri: str = Field(default="", max_length=2048)
    code_challenge: str = Field(default="", max_length=128)
    code_challenge_method: str = Field(default="", max_length=20)
    response_type: str = Field(default="", max_length=20)
    scope: str = Field(default="", max_length=30)
    state: str = Field(default="", max_length=512)
    allow: bool = True


def router(get_db, query, current_user, deliver, public_web_url, family_vault_redirect):
    routes = APIRouter(prefix=PREFIX)
    callback = registered_redirect(family_vault_redirect)

    @contextmanager
    def transaction():
        with closing(get_db()) as connection, connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
            yield cursor

    def browser_owner(user=Depends(current_user)):
        if not user.get("user_id") or user.get("auth_method") != "session" or user["role"] != "admin":
            raise HTTPException(403, "A library administrator must approve or manage connections.", headers=PRIVATE)
        return user["user_id"]

    def browser_action(request: Request, user_id=Depends(browser_owner)):
        if request.headers.get("x-sundayroll-connection-action") != "1":
            raise HTTPException(403, "Open SundayRoll to manage connections.", headers=PRIVATE)
        return user_id

    def bearer(request):
        scheme, _, token = request.headers.get("authorization", "").partition(" ")
        if scheme.lower() == "bearer" and TOKEN.fullmatch(token):
            rows = query("SELECT g.* " + LIVE_GRANT + " AND g.access_hash = %s AND g.access_expires_at > now()",
                         (digest(token),))
            if rows:
                return rows[0]
        raise HTTPException(401, "Valid media access token required.",
                            headers={**PRIVATE, "WWW-Authenticate": 'Bearer error="invalid_token"'})

    def issue(cursor, grant_id, exchange=None):
        access, refresh = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        if exchange is None:
            cursor.execute(
                """UPDATE connected_media_grants SET access_hash = %s,
                   access_expires_at = LEAST(expires_at, now() + %s * interval '1 second')
                   WHERE id = %s RETURNING client_id,
                   floor(extract(epoch FROM access_expires_at - now()))::int AS ttl""",
                (digest(access), ACCESS_SECONDS, grant_id))
        else:
            cursor.execute("DELETE FROM connected_media_grants WHERE expires_at <= now()")
            cursor.execute(
                """INSERT INTO connected_media_grants (client_id,user_id,album_id,media_secret,access_hash,
                   access_expires_at,expires_at)
                   VALUES (%s,%s,%s,%s,%s,now() + %s * interval '1 second',now() + interval '30 days')
                   RETURNING id, client_id, %s AS ttl""",
                (exchange["client_id"], exchange["user_id"], exchange["album_id"],
                 secrets.token_hex(32), digest(access), ACCESS_SECONDS, ACCESS_SECONDS))
        issued = cursor.fetchone()
        cursor.execute("INSERT INTO connected_media_refresh (token_hash, grant_id) VALUES (%s,%s)",
                       (digest(refresh), grant_id or issued["id"]))
        return JSONResponse({"access_token": access, "refresh_token": refresh, "token_type": "Bearer",
                             "expires_in": issued["ttl"], "scope": SCOPE[issued["client_id"]]}, headers=PRIVATE)

    def device_origin():
        base = urlsplit(verification_url(public_web_url))
        if base.path != "/activate":
            raise HTTPException(503, "Configure the SundayRoll public web origin.", headers=PRIVATE)
        return f"{base.scheme}://{base.netloc}"

    @routes.post("/device")
    def device(client_id: str = Depends(form_client)):
        if client_id != "mellow":
            return oauth_error("invalid_client")
        url = f"{device_origin()}/connect?client_id=mellow"
        if not attempt_allowed(query, "connected-media-device", "mellow", 120):
            return JSONResponse({"error": "slow_down"}, 429, headers={**PRIVATE, "Retry-After": "600"})
        with transaction() as cursor:
            cursor.execute("DELETE FROM connected_media_exchanges WHERE expires_at <= now()")
            for _ in range(3):
                device_code = secrets.token_urlsafe(32)
                code, code_hash = pairing.mint_code()
                cursor.execute(
                    """INSERT INTO connected_media_exchanges (proof_hash, client_id, user_code_hash, expires_at)
                       VALUES (%s,'mellow',%s,now() + %s * interval '1 second')
                       ON CONFLICT DO NOTHING RETURNING proof_hash""",
                    (digest(device_code), code_hash, EXCHANGE_SECONDS))
                if cursor.fetchone():
                    return JSONResponse({"device_code": device_code, "user_code": pairing.format_code(code),
                                         "verification_uri": url, "interval": POLL_SECONDS,
                                         "expires_in": EXCHANGE_SECONDS}, headers=PRIVATE)
        return oauth_error("temporarily_unavailable")

    @routes.get("/albums")
    def albums(after: UUID | None = None, q: str = Query("", max_length=120), _user=Depends(browser_owner)):
        rows = query(
            """SELECT id::text, name FROM albums WHERE (%s::uuid IS NULL OR id > %s::uuid)
               AND strpos(lower(name),lower(%s)) > 0 ORDER BY id LIMIT 51""",
            (str(after) if after else None, str(after) if after else None, q.strip()))
        return JSONResponse({"items": rows[:50], "next_cursor": rows[49]["id"] if len(rows) > 50 else None},
                            headers=PRIVATE)

    @routes.post("/consent")
    def consent(body: Consent, user_id=Depends(browser_action)):
        if body.allow and not body.album_id:
            raise HTTPException(400, "Choose an album to share.", headers=PRIVATE)
        if body.client_id == "family-vault":
            if (not callback or body.redirect_uri != callback or body.response_type != "code"
                    or body.code_challenge_method != "S256" or not TOKEN.fullmatch(body.code_challenge)
                    or not body.state or body.scope != SCOPE["family-vault"]):
                raise HTTPException(400, "This Family Vault connection request is invalid or unavailable.",
                                    headers=PRIVATE)
            if not body.allow:
                return JSONResponse({"redirect_to": callback + "?" + urlencode({
                    "error": "access_denied", "state": body.state})}, headers=PRIVATE)
            code = secrets.token_urlsafe(32)
            with transaction() as cursor:
                cursor.execute("DELETE FROM connected_media_exchanges WHERE expires_at <= now()")
                cursor.execute(
                    """INSERT INTO connected_media_exchanges
                       (proof_hash,client_id,redirect_uri,challenge,user_id,album_id,expires_at)
                       SELECT %s,'family-vault',%s,%s,%s,id,now() + %s * interval '1 second'
                       FROM albums WHERE id = %s RETURNING proof_hash""",
                    (digest(code), callback, body.code_challenge, user_id, EXCHANGE_SECONDS, str(body.album_id)))
                if not cursor.fetchone():
                    raise HTTPException(404, "Album is unavailable.", headers=PRIVATE)
            return JSONResponse({"redirect_to": callback + "?" + urlencode({"code": code, "state": body.state})},
                                headers=PRIVATE)

        if not body.allow:
            raise HTTPException(400, "Close this page to cancel.", headers=PRIVATE)
        if not attempt_allowed(query, "connected-media-approve", user_id, 10):
            raise HTTPException(429, "Too many attempts. Try again shortly.", headers=PRIVATE)
        code = body.user_code.strip().upper()
        if (any(ch not in pairing.ALPHABET + " -" for ch in code)
                or len(pairing.normalise(code)) != pairing.CODE_LENGTH):
            raise HTTPException(400, "Enter the code shown in Mellow.", headers=PRIVATE)
        rows = query(
            """UPDATE connected_media_exchanges e SET user_id = %s, album_id = a.id
               FROM albums a WHERE a.id = %s AND e.client_id = 'mellow' AND e.user_code_hash = %s
               AND e.expires_at > now() AND e.user_id IS NULL RETURNING e.proof_hash""",
            (user_id, str(body.album_id), pairing.hash_code(code)))
        if not rows:
            raise HTTPException(404, "The code or album is unavailable.", headers=PRIVATE)
        return JSONResponse({"approved": True}, headers=PRIVATE)

    @routes.post("/token")
    def token(form: dict = Depends(oauth_form)):
        grant_type, client = form.get("grant_type"), form.get("client_id")
        if client not in SCOPE:
            return oauth_error("invalid_client")

        if grant_type == "authorization_code" and client == "family-vault":
            code, verifier = form.get("code", ""), form.get("code_verifier", "")
            if not callback or form.get("redirect_uri") != callback or not TOKEN.fullmatch(code) or not VERIFIER.fullmatch(verifier):
                return oauth_error("invalid_grant")
            with transaction() as cursor:
                cursor.execute(
                    """DELETE FROM connected_media_exchanges e USING users u WHERE e.proof_hash = %s
                       AND e.client_id = %s AND e.redirect_uri = %s AND e.challenge = %s
                       AND e.expires_at > now() AND u.id = e.user_id AND u.role = 'admin' RETURNING e.*""",
                    (digest(code), client, callback, challenge_for(verifier)))
                exchange = cursor.fetchone()
                return issue(cursor, None, exchange) if exchange else oauth_error("invalid_grant")

        if grant_type == DEVICE_GRANT and client == "mellow":
            device_code = form.get("device_code", "")
            if not TOKEN.fullmatch(device_code):
                return oauth_error("invalid_grant")
            hashed = digest(device_code)
            with transaction() as cursor:
                cursor.execute(
                    """SELECT * FROM connected_media_exchanges WHERE proof_hash = %s AND client_id = %s
                       AND expires_at > now() FOR UPDATE""", (hashed, client))
                exchange = cursor.fetchone()
                if not exchange:
                    return oauth_error("expired_token")
                ready = exchange["next_poll_at"] <= datetime.now(timezone.utc)
                if not ready or not exchange["user_id"]:
                    cursor.execute(
                        """UPDATE connected_media_exchanges
                           SET next_poll_at = greatest(now(),next_poll_at) + %s * interval '1 second'
                           WHERE proof_hash = %s""", (POLL_SECONDS, hashed))
                    return oauth_error("authorization_pending" if ready else "slow_down",
                                       **{"Retry-After": str(POLL_SECONDS)})
                cursor.execute("SELECT 1 FROM users WHERE id = %s AND role = 'admin'", (exchange["user_id"],))
                if not cursor.fetchone():
                    return oauth_error("access_denied")
                cursor.execute("DELETE FROM connected_media_exchanges WHERE proof_hash = %s", (hashed,))
                return issue(cursor, None, exchange)

        if grant_type == "refresh_token":
            refresh = form.get("refresh_token", "")
            if not TOKEN.fullmatch(refresh):
                return oauth_error("invalid_grant")
            hashed = digest(refresh)
            with transaction() as cursor:
                # Lock the grant before reading the refresh row so concurrent rotations
                # serialize, including reuse of a previous refresh token.
                cursor.execute(
                    """SELECT g.id """ + LIVE_GRANT + """ AND g.client_id = %s AND g.id =
                    (SELECT grant_id FROM connected_media_refresh WHERE token_hash = %s) FOR UPDATE OF g""",
                    (client, hashed))
                grant = cursor.fetchone()
                if not grant:
                    return oauth_error("invalid_grant")
                cursor.execute("SELECT used_at FROM connected_media_refresh WHERE token_hash = %s", (hashed,))
                if cursor.fetchone()["used_at"]:
                    cursor.execute("DELETE FROM connected_media_grants WHERE id = %s", (grant["id"],))
                    return oauth_error("invalid_grant")
                cursor.execute("UPDATE connected_media_refresh SET used_at = now() WHERE token_hash = %s", (hashed,))
                return issue(cursor, grant["id"])
        return oauth_error("unsupported_grant_type")

    @routes.get("/connections")
    def connections(response: Response, user_id=Depends(browser_owner)):
        response.headers.update(PRIVATE)
        rows = query(
            """SELECT g.id::text, g.client_id, a.name AS album, g.expires_at
               FROM connected_media_grants g JOIN albums a ON a.id = g.album_id
               WHERE g.user_id = %s AND g.expires_at > now() ORDER BY g.created_at DESC""", (user_id,))
        return {"connections": rows}

    @routes.delete("/connections/{connection_id}")
    def revoke(connection_id: UUID, user_id=Depends(browser_action)):
        query("DELETE FROM connected_media_grants WHERE id = %s AND user_id = %s",
              (str(connection_id), user_id), fetch=False)
        return Response(status_code=204, headers=PRIVATE)

    @routes.get("/media")
    def list_media(request: Request, cursor: UUID | None = None, limit: int = Query(40, ge=1, le=100),
                   kind: Literal["photo", "video"] | None = None):
        grant = bearer(request)
        media = kind or ("video" if grant["client_id"] == "mellow" else None)
        if grant["client_id"] == "mellow" and media != "video":
            raise HTTPException(403, "Mellow has access to videos only.", headers=PRIVATE)
        after = str(cursor) if cursor else None
        rows = query(
            """SELECT p.id::text, p.media_kind AS kind, COALESCE(NULLIF(p.title,''),'Untitled') AS title,
                      p.media_type AS content_type, p.duration_seconds, p.taken_at
               FROM album_photos ap JOIN photos p ON p.id = ap.photo_id
               WHERE ap.album_id = %s AND (%s::uuid IS NULL OR ap.photo_id > %s::uuid)
               AND (%s::text IS NULL OR p.media_kind = %s) AND """ + NAS_MEDIA +
            " ORDER BY ap.photo_id LIMIT %s", (grant["album_id"], after, after, media, media, limit + 1))
        return JSONResponse(jsonable_encoder({"items": rows[:limit],
                            "next_cursor": rows[limit - 1]["id"] if len(rows) > limit else None}), headers=PRIVATE)

    def check_member(grant, media_id):
        rows = query(
            """SELECT 1 FROM album_photos ap JOIN photos p ON p.id = ap.photo_id
               WHERE ap.album_id = %s AND ap.photo_id = %s
               AND (%s != 'mellow' OR p.media_kind = 'video') AND """ + NAS_MEDIA,
            (grant["album_id"], str(media_id), grant["client_id"]))
        if not rows:
            raise HTTPException(404, "Media is unavailable in this connection.", headers=PRIVATE)

    @routes.post("/media/{media_id}/ticket")
    def ticket(media_id: UUID, request: Request, variant: MEDIA_VARIANT = "original"):
        grant = bearer(request)
        check_member(grant, media_id)
        expires = min(int(datetime.now(timezone.utc).timestamp()) + TICKET_SECONDS,
                      int(grant["expires_at"].timestamp()))
        params = urlencode({"variant": variant, "connection": grant["id"], "expires": expires,
                            "signature": signature(grant, media_id, variant, expires)})
        return JSONResponse({"url": f"/api{PREFIX}/media/{media_id}/content?{params}", "expires_at": expires},
                            headers=PRIVATE)

    @routes.api_route("/media/{media_id}/content", methods=["GET", "HEAD"])
    def content(media_id: UUID, request: Request, variant: MEDIA_VARIANT = "original",
                connection: UUID | None = None, expires: int = 0, signature_value: str = Query("", alias="signature")):
        if connection is None:
            grant = bearer(request)
        else:
            rows = query("SELECT g.* " + LIVE_GRANT + " AND g.id = %s", (str(connection),))
            if (not rows or expires <= int(datetime.now(timezone.utc).timestamp())
                    or not re.fullmatch(r"[a-f0-9]{64}", signature_value)
                    or not hmac.compare_digest(signature(rows[0], media_id, variant, expires), signature_value)):
                raise HTTPException(401, "This media URL is invalid or has expired.", headers=PRIVATE)
            grant = rows[0]
        check_member(grant, media_id)
        response = deliver(str(media_id), variant, None, request, format="jpeg" if variant != "original" else "auto")
        response.headers.update(PRIVATE)
        return response

    return routes


def signature(grant, media_id, variant, expires):
    return hmac.new(bytes.fromhex(grant["media_secret"]), f"{media_id}:{variant}:{expires}".encode(),
                    hashlib.sha256).hexdigest()


async def oauth_form(request: Request):
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/x-www-form-urlencoded":
        raise HTTPException(400, "Use application/x-www-form-urlencoded.", headers=PRIVATE)
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 8192:
            raise HTTPException(413, "Request is too large.", headers=PRIVATE)
        data.extend(chunk)
    try:
        pairs = parse_qsl(data.decode("ascii"), keep_blank_values=True, strict_parsing=True, max_num_fields=12,
                          errors="strict")
        if len(dict(pairs)) != len(pairs):
            raise ValueError("Duplicate OAuth parameter")
        return dict(pairs)
    except (UnicodeError, ValueError):
        raise HTTPException(400, "Invalid OAuth form.", headers=PRIVATE) from None


def form_client(form: dict = Depends(oauth_form)):
    return form.get("client_id", "")
