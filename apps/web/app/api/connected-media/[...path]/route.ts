import { type NextRequest, NextResponse } from "next/server";
import { BACKEND_URL, isR2ThumbnailRedirect } from "@/lib/backend-url";
import { getSessionFromRequest } from "@/lib/oauth";

const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const publicRoutes = /^(?:POST:(?:device|token)|GET:media)$/;
const mediaRoutes = new RegExp(`^(?:(?:GET|HEAD):media/${uuid}/content|POST:media/${uuid}/ticket)$`);
const browserRoutes = new RegExp(`^(?:GET:(?:albums|connections)|POST:consent|DELETE:connections/${uuid})$`);
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Pragma": "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox",
};

function problem(detail: string, status: number) {
  return NextResponse.json({ detail }, { status, headers: privateHeaders });
}

async function smallBody(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const bytes = new Uint8Array(8192);
  let written = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return bytes.subarray(0, written);
      if (written + value.length > bytes.length) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, written);
      written += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

async function handle(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const target = path.join("/");
  const key = `${request.method}:${target}`;
  const browser = browserRoutes.test(key);
  const media = mediaRoutes.test(key) || key === "GET:media";
  if (!browser && !media && !publicRoutes.test(key)) return problem("Connection endpoint unavailable.", 404);

  const upstreamHeaders = new Headers();
  if (browser) {
    if (request.method !== "GET" && (request.headers.get("origin") !== request.nextUrl.origin ||
        request.headers.get("sec-fetch-site") === "cross-site")) {
      return problem("Open SundayRoll to manage connections.", 403);
    }
    const session = getSessionFromRequest(request)?.session_token;
    if (!session) return problem("Sign in to SundayRoll to manage connections.", 401);
    upstreamHeaders.set("X-Session-Token", session);
    if (request.method !== "GET") upstreamHeaders.set("X-SundayRoll-Connection-Action", "1");
  } else if (media) {
    for (const key of ["authorization", "range", "if-range", "accept", "if-none-match"]) {
      const value = request.headers.get(key);
      if (value) upstreamHeaders.set(key, value);
    }
  }

  let body: Uint8Array<ArrayBuffer> | null | undefined;
  if (request.method === "POST" && !media) {
    const type = request.headers.get("content-type")?.split(";")[0];
    if (type !== (browser ? "application/json" : "application/x-www-form-urlencoded")) {
      return problem("Unsupported request format.", 415);
    }
    upstreamHeaders.set("Content-Type", type);
    body = await smallBody(request);
    if (body === null) return problem("Request is too large.", 413);
  }

  try {
    // Keep the media bytes on the NAS path. Never forward a browser cookie or a
    // privileged API key from here, and never send a scoped bearer to a redirect.
    const upstream = await fetch(`${BACKEND_URL}/connected-media/${target}${request.nextUrl.search}`, {
      method: request.method,
      body,
      headers: upstreamHeaders,
      redirect: "manual",
      cache: "no-store",
      signal: request.signal,
    });
    const headers = new Headers(privateHeaders);
    if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) {
      const location = upstream.headers.get("location");
      await upstream.body?.cancel();
      if (upstream.status !== 307 || !target.endsWith("/content") ||
          new URLSearchParams(request.nextUrl.search).get("variant") !== "thumb" || !isR2ThumbnailRedirect(location)) {
        return problem("Media location unavailable.", 502);
      }
      headers.set("Location", location!);
      return new NextResponse(null, { status: 307, headers });
    }
    for (const key of ["content-type", "content-range", "accept-ranges", "content-disposition", "etag", "retry-after", "www-authenticate"]) {
      const value = upstream.headers.get(key);
      if (value) headers.set(key, value);
    }
    const length = upstream.headers.get("content-length");
    if (target.endsWith("/content") && length && !upstream.headers.has("content-encoding")) {
      headers.set("Content-Length", length);
    }
    const empty = request.method === "HEAD" || [204, 304].includes(upstream.status);
    return new NextResponse(empty ? null : upstream.body, { status: upstream.status, headers });
  } catch {
    return problem("Couldn’t reach the SundayRoll media server.", 502);
  }
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const DELETE = handle;
