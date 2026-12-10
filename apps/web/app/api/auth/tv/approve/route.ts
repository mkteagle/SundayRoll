import { NextRequest, NextResponse } from "next/server";
import { ACCOUNT_BACKEND_URL } from "@/lib/backend-url";
import { getSessionFromRequest } from "@/lib/oauth";

const headers = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ detail: "Open the activation page to approve Apple TV." }, { status: 403, headers });
  }

  const session = getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ detail: "Sign in to approve Apple TV." }, { status: 401, headers });
  }

  const body = await request.json().catch(() => null);
  if (typeof body?.user_code !== "string" || body.user_code.length > 24) {
    return NextResponse.json({ detail: "Enter the code shown on Apple TV." }, { status: 400, headers });
  }

  try {
    const upstream = await fetch(`${ACCOUNT_BACKEND_URL}/auth/tv/approve`, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json", "X-Session-Token": session.session_token },
      body: JSON.stringify({ user_code: body.user_code }),
    });
    const status = upstream.status;
    if (upstream.ok) return NextResponse.json({ approved: true }, { headers });
    const detail = status === 401 ? "Sign in to approve Apple TV." :
      status === 404 ? "That TV code is invalid, expired, or already approved." :
      status === 429 ? "Too many code attempts. Try again shortly." :
      "Couldn’t approve Apple TV. Try again.";
    return NextResponse.json({ detail }, { status: [401, 403, 404, 429].includes(status) ? status : 502, headers });
  } catch {
    return NextResponse.json({ detail: "Couldn’t reach your Sunday Roll server." }, { status: 502, headers });
  }
}
