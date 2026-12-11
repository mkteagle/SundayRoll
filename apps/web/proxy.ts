import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { decryptToken } from "@/lib/oauth";

const RETIRED_HOST = "kindredphotos.app";

export function proxy(request: NextRequest) {
  if (request.nextUrl.hostname === RETIRED_HOST) {
    return NextResponse.redirect("https://sundayroll.app/404", 303);
  }

  const session = request.cookies.get("kindred_session");
  const flickrToken = request.cookies.get("flickr_token");
  const { pathname } = request.nextUrl;

  // Existing hosted sign-in sessions and native app callbacks still use this host.
  if (request.nextUrl.hostname === "www.kindredphotos.app" &&
      ((pathname === "/" && !session && !flickrToken) || pathname === "/privacy" ||
       pathname === "/terms" || pathname === "/docs" || pathname.startsWith("/docs/"))) {
    const canonical = new URL("https://sundayroll.app");
    canonical.pathname = pathname;
    canonical.search = request.nextUrl.search;
    return NextResponse.redirect(canonical, 308);
  }

  if (pathname === "/" && session?.value && decryptToken(session.value)?.session_token) {
    const response = NextResponse.redirect(new URL("/gallery", request.url));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  // Allow: landing page, demo, login, join, reset, API routes, docs, static files
  if (
    pathname === "/" ||
    pathname === "/demo" ||
    pathname.startsWith("/demo/") ||
    pathname === "/login" ||
    pathname === "/404" ||
    pathname === "/pair" ||
    pathname === "/activate" ||
    pathname === "/.well-known/webauthn" ||
    pathname.startsWith("/join") ||
    pathname.startsWith("/reset") ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/docs") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/screenshots") ||
    pathname.endsWith(".svg") ||
    pathname.endsWith(".ico") ||
    pathname.endsWith(".png") ||
    pathname.endsWith(".jpg") ||
    pathname.endsWith(".webp")
  ) {
    return NextResponse.next();
  }

  // Allow if either session cookie or legacy flickr token exists
  if (!session && !flickrToken) {
    const login = new URL("/login", request.url);
    login.searchParams.set("return", pathname + request.nextUrl.search);
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    { source: "/:path*", has: [{ type: "host", value: "kindredphotos.app" }] },
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
