import assert from "node:assert/strict";
import { test } from "node:test";

test("authenticated video playback keeps the selected range URL on the web origin", async () => {
  process.env.COOKIE_SECRET = "playback-proxy-test";
  process.env.BACKEND_URL = "https://nas.example";
  process.env.KINDRED_CATALOG_BACKEND_URL = "https://catalog.example";
  const { NextRequest } = await import("next/server");
  const { encryptToken } = await import("../lib/oauth");
  const { GET } = await import("../app/api/backend/[...path]/route");
  const cookie = `kindred_session=${encryptToken({ session_token: "session" })}`;
  const context = { params: Promise.resolve({ path: ["photos", "video-id", "local"] }) };
  const page = "https://photos.example/api/backend/photos/video-id/local";
  const key = "a".repeat(64);
  const rendition = `?variant=original&playback=${key}`;
  let target = rendition;
  let calls = 0;
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input, options) => {
      calls++;
      const url = new URL(String(input));
      const headers = new Headers(options?.headers);
      assert.equal(url.origin, "https://nas.example");
      assert.equal(headers.get("x-session-token"), "session");
      const playback = url.searchParams.get("playback");
      if (playback === "auto") {
        assert.equal(options?.redirect, "manual");
        return new Response(null, { status: 307, headers: { location: target } });
      }
      assert.equal(playback, key);
      assert.equal(headers.get("range"), "bytes=64-66");
      return new Response("abc", {
        status: 206,
        headers: { "content-type": "video/mp4", "content-range": "bytes 64-66/100", "accept-ranges": "bytes" },
      });
    };

    const select = page + "?variant=original&playback=auto";
    assert.equal((await GET(new NextRequest(select), context)).status, 401);
    assert.equal(calls, 0);
    const preview = await GET(new NextRequest(select, { headers: { cookie } }), context);
    assert.equal(preview.status, 307);
    assert.equal(preview.headers.get("location"), rendition);
    assert.equal(preview.headers.get("vary"), "Cookie");

    const result = await GET(new NextRequest(new URL(rendition, page), {
      headers: { cookie, Range: "bytes=64-66" },
    }), context);
    assert.equal(result.status, 206);
    assert.equal(result.headers.get("content-range"), "bytes 64-66/100");
    assert.equal(await result.text(), "abc");

    target = "?variant=original";
    const fallback = await GET(new NextRequest(select, { headers: { cookie } }), context);
    assert.equal(fallback.status, 307);
    assert.equal(fallback.headers.get("location"), target);

    target = "https://other.example/file.mp4";
    assert.equal((await GET(new NextRequest(select, { headers: { cookie } }), context)).status, 502);
  } finally {
    globalThis.fetch = realFetch;
  }
});
