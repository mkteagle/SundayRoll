import { origin } from "@/lib/public-site";

export function GET() {
  return new Response(`User-agent: *
Allow: /
Disallow: /api/
Disallow: /gallery
Disallow: /settings
Disallow: /join/
Disallow: /reset/
Disallow: /connect
Disallow: /s/

Sitemap: ${origin}/sitemap.xml
`, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
