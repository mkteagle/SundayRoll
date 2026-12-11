import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET } from "../app/404/route";
import { proxy } from "../proxy";

test("the bare legacy domain sends every path to the same public 404", () => {
  for (const path of ["/", "/people?source=old", "/api/auth/apple/callback", "/_next/static/file.js"]) {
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
