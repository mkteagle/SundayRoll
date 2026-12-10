import type { NextRequest } from "next/server";

export function GET(request: NextRequest) {
  if (request.nextUrl.hostname !== "www.kindredphotos.app") {
    return new Response(null, { status: 404 });
  }
  return Response.json({ origins: ["https://sundayroll.app"] }, {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
