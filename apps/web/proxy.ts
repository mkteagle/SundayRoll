import { origin, isPublicPage } from "./lib/public-site";
import { GET as notFoundPage } from "./app/404/route";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { decryptToken } from "@/lib/oauth";

const RETIRED_HOST = "kindredphotos.app";

const privateSections = new Set([
  "activity",
  "albums",
  "animals",
  "categories",
  "colors",
  "connect",
  "duplicates",
  "events",
  "favorites",
  "gallery",
  "inbox",
  "landmarks",
  "live-photos",
  "locations",
  "objects",
  "people",
  "photos",
  "pipelines",
  "review",
  "s",
  "search",
  "settings",
  "shares",
  "states",
  "storage",
  "sync",
  "timeline",
  "together",
  "upload",
  "vehicles",
  "videos"
]);

export function proxy(request: NextRequest) {
  const { pathname, hostname } = request.nextUrl;
  const safeMethod = request.method === "GET" || request.method === "HEAD";
  if (hostname === RETIRED_HOST && (!safeMethod || !isPublicPage(pathname))) {
    return NextResponse.redirect("https://sundayroll.app/404", 303);
  }

  const session = request.cookies.get("kindred_session");
  const flickrToken = request.cookies.get("flickr_token");


  // Existing hosted sign-in sessions and native app callbacks still use this host.
  if (hostname === RETIRED_HOST || (hostname === "www.kindredphotos.app" &&
      safeMethod && isPublicPage(pathname) && (pathname !== "/" || (!session && !flickrToken)))) {
    const canonical = new URL(origin);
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
    isPublicPage(pathname) ||
    pathname === "/login" ||
    pathname === "/404" ||
    pathname === "/pair" ||
    pathname === "/activate" ||
    pathname === "/.well-known/webauthn" ||
    pathname.startsWith("/join") ||
    pathname.startsWith("/reset") ||
    pathname.startsWith("/api/") ||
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

  // Unknown public URLs must not look like a successful login page to crawlers.
  const section = pathname.split("/")[1];
  if (safeMethod && !privateSections.has(section)) return notFoundPage();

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
