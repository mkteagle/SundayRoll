import assert from "node:assert/strict";
import { test } from "node:test";

test("connected media proxy keeps session and OAuth credentials separate", async () => {
  process.env.COOKIE_SECRET = "connected-media-test";
  process.env.BACKEND_URL = "https://nas.example";
  process.env.API_KEY = "never-forward";
  const { NextRequest } = await import("next/server");
  const { encryptToken } = await import("../lib/oauth");
  const { GET, HEAD, POST } = await import("../app/api/connected-media/[...path]/route");
  const legacy = await import("../app/api/backend/[...path]/route");
  const route = (...path: string[]) => ({ params: Promise.resolve({ path }) });
  const origin = "https://sundayroll.example";
  const base = origin + "/api/connected-media";
  const id = "1d7ec0f1-c0d4-4fd0-bb29-45a86e464547";
  const cookie = `kindred_session=${encryptToken({ session_token: "browser-session" })}`;
  const realFetch = globalThis.fetch;
  let calls = 0;
  let thumbnailLocation = "https://not-allowed.example/file";
  try {
    globalThis.fetch = async (input, init) => {
      calls += 1;
      const url = new URL(String(input));
      assert.equal(url.origin, "https://nas.example");
      assert.equal(init?.redirect, "manual");
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("x-api-key"), null);
      assert.equal(headers.get("cookie"), null);
      if (url.pathname.endsWith("/consent")) {
        assert.equal(headers.get("x-session-token"), "browser-session");
        assert.equal(headers.get("x-sundayroll-connection-action"), "1");
        assert.equal(headers.get("authorization"), null);
        assert.equal(new TextDecoder().decode(init?.body as Uint8Array), "{}");
        return Response.json({ approved: true });
      }
      assert.equal(headers.get("x-session-token"), null);
      if (url.pathname.endsWith("/token")) {
        assert.equal(headers.get("authorization"), null);
        assert.equal(headers.get("content-type"), "application/x-www-form-urlencoded");
        return Response.json({ access_token: "test-token" });
      }
      assert.equal(headers.get("authorization"), "Bearer test-token");
      if (init?.method === "HEAD") {
        return new Response(null, { headers: { "content-type": "video/mp4", "accept-ranges": "bytes" } });
      }
      if (url.searchParams.get("variant") === "thumb") {
        return new Response(null, { status: 307, headers: { location: thumbnailLocation } });
      }
      assert.equal(headers.get("range"), "bytes=0-2");
      return new Response("abc", { status: 206, headers: {
        "content-type": "video/mp4", "accept-ranges": "bytes", "content-range": "bytes 0-2/10", "content-length": "3",
      } });
    };

    const consent = (requestOrigin: string) => new NextRequest(base + "/consent", {
      method: "POST", headers: { origin: requestOrigin, cookie, authorization: "Bearer ignore", "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal((await POST(consent("https://other.example"), route("consent"))).status, 403);
    assert.equal((await legacy.POST(consent(origin), route("connected-media/consent"))).status, 404);
    assert.equal((await GET(new NextRequest(base + "/albums"), route("albums"))).status, 401);
    assert.equal(calls, 0);
    assert.equal((await POST(consent(origin), route("consent"))).status, 200);

    const token = await POST(new NextRequest(base + "/token", {
      method: "POST", headers: { cookie, authorization: "Bearer ignore", "Content-Type": "application/x-www-form-urlencoded" },
      body: "client_id=mellow",
    }), route("token"));
    assert.equal(token.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await token.json(), { access_token: "test-token" });

    const headers = { cookie, authorization: "Bearer test-token", range: "bytes=0-2" };
    const endpoint = `/media/${id}/content`;
    const media = route("media", id, "content");
    const range = await GET(new NextRequest(base + endpoint, { headers }), media);
    assert.equal(range.status, 206);
    assert.equal(await range.text(), "abc");
    assert.equal(range.headers.get("content-range"), "bytes 0-2/10");
    assert.equal(range.headers.get("cache-control"), "private, no-store");

    const head = await HEAD(new NextRequest(base + endpoint, { method: "HEAD", headers }), media);
    assert.equal(head.headers.get("accept-ranges"), "bytes");
    assert.equal(await head.text(), "");

    const thumb = () => GET(new NextRequest(base + endpoint + "?variant=thumb", { headers }), media);
    assert.equal((await thumb()).status, 502);
    thumbnailLocation = `https://${"a".repeat(32)}.r2.cloudflarestorage.com/private/thumbnails/v1/${id}.jpg?X-Amz-Signature=fixture`;
    const redirect = await thumb();
    assert.equal(redirect.status, 307);
    assert.equal(redirect.headers.get("location"), thumbnailLocation);
    assert.equal(calls, 6);
  } finally {
    globalThis.fetch = realFetch;
  }
});
