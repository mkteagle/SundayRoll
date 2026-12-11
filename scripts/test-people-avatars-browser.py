"""Check the People grid against a running local web app using synthetic covers."""

import asyncio
import os
from urllib.parse import urlsplit

from playwright.async_api import async_playwright

BASE_URL = os.environ.get("SUNDAYROLL_TEST_URL", "http://localhost:3109").rstrip("/")
COVERS = {"portrait": (120, 280), "landscape": (280, 120), "square": (180, 180)}
ALBUMS = [
    {
        "album_id": name,
        "display_name": "Portrait With a Longer Name That Wraps" if name == "portrait" else name.title(),
        "photo_count": 12,
        "cover_photo_id": None if name == "no cover" else name,
        "cover_media_kind": "photo",
    }
    for name in (*COVERS, "unavailable", "no cover")
]


async def verify_avatars(browser, width):
    context = await browser.new_context(viewport={"width": width, "height": 850})
    await context.add_cookies([{"name": "kindred_session", "value": "fixture", "url": BASE_URL}])
    release_images = asyncio.Event()

    async def api(route):
        path = urlsplit(route.request.url).path
        if path.endswith("/auth/me"):
            return await route.fulfill(json={"loggedIn": True, "role": "member", "username": "Fixture"})
        if path.endswith("/ugreen/people"):
            return await route.fulfill(json={"albums": ALBUMS, "next_offset": None})
        if "/photos/" in path:
            await release_images.wait()
            cover = path.split("/photos/", 1)[1].split("/", 1)[0]
            if cover not in COVERS:
                return await route.fulfill(status=404)
            w, h = COVERS[cover]
            return await route.fulfill(content_type="image/svg+xml", body=(
                f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}">'
                '<rect width="100%" height="100%" fill="tomato"/></svg>'
            ))
        return await route.fulfill(json={})

    try:
        await context.route("**/api/**", api)
        page = await context.new_page()
        await page.goto(f"{BASE_URL}/people")
        cards = page.locator(".kx-peoplegrid .kx-personcard")
        names = [album["display_name"] for album in ALBUMS]
        for name in names:
            await cards.filter(has_text=name).wait_for()

        async def dimensions():
            boxes = []
            for name in names:
                card = cards.filter(has_text=name)
                avatar = card.locator(".kx-photo-thumbnail, .kx-personcard-fallback")
                box = await avatar.bounding_box()
                assert box and 0 < box["width"] <= 104, (name, width, box)
                assert abs(box["width"] - box["height"]) < 0.1, (name, width, box)
                assert await avatar.evaluate("(node) => getComputedStyle(node).borderTopLeftRadius") in {"50%", "999px"}
                boxes.append((box["width"], box["height"]))
            assert all(abs(w - boxes[0][0]) < 0.1 for w, _ in boxes), (width, boxes)
            return boxes

        loading = await dimensions()
        release_images.set()
        for name in COVERS:
            photo = cards.filter(has_text=name.title()).locator(".kx-photo-thumbnail[data-state=loaded] img")
            await photo.wait_for()
            assert await photo.evaluate("(img) => getComputedStyle(img).objectFit") == "cover"
            box = await photo.bounding_box()
            assert box and all(abs(box[key] - side) < 0.1
                               for key, side in zip(("width", "height"), loading[0])), (name, width, box)
        await cards.filter(has_text="Unavailable").locator("[data-state=unavailable]").wait_for()
        assert await dimensions() == loading
        print(f"People avatars at {width}px: {loading[0]} in every state")
    finally:
        release_images.set()
        await context.close()


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("CHROME_PATH"))
        try:
            for width in (320, 390, 1280, 1628):
                await verify_avatars(browser, width)
        finally:
            await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
