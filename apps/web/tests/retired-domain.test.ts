import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET } from "../app/404/route";
import { proxy } from "../proxy";

test("private and callback routes on the retired apex stay isolated", () => {
  for (const path of ["/people?source=old", "/api/auth/apple/callback", "/_next/static/file.js"]) {
    const response = proxy(new NextRequest(`https://kindredphotos.app${path}`));
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "https://sundayroll.app/404");
  }

  const response = proxy(new NextRequest("https://kindredphotos.app/api/auth/apple/callback", { method: "POST" }));
  assert.equal(response.status, 303);
});

test("the 404 returns a real not-found status without sign-in and leaves other hosts alone", async () => {
  assert.equal(proxy(new NextRequest("https://sundayroll.app/404")).headers.get("x-middleware-next"), "1");
  const page = GET();
  assert.equal(page.status, 404);
  assert.match(await page.text(), /<h1>Page not found<\/h1>/);

  for (const host of ["www.kindredphotos.app", "nas.kindredphotos.app"]) {
    assert.equal(proxy(new NextRequest(`https://${host}/api/auth/me`)).headers.get("x-middleware-next"), "1");
  }
});

test("public page migrations retain destinations and queries", () => {
  for (const host of ["kindredphotos.app", "www.kindredphotos.app"]) {
    for (const path of ["/", "/docs/guides?q=1", "/demo", "/privacy", "/terms"]) {
      const response = proxy(new NextRequest("https://" + host + path));
      assert.equal(response.status, 308);
      assert.equal(response.headers.get("location"), "https://sundayroll.app" + path);
    }
  }
});

test("crawl endpoints are public, unknown URLs fail and private pages require login", () => {
  for (const path of ["/robots.txt", "/sitemap.xml"]) {
    assert.equal(proxy(new NextRequest("https://sundayroll.app" + path)).headers.get("x-middleware-next"), "1");
  }
  assert.equal(proxy(new NextRequest("https://sundayroll.app/missing")).status, 404);
  assert.equal(proxy(new NextRequest("https://sundayroll.app/gallery")).status, 307);
});
