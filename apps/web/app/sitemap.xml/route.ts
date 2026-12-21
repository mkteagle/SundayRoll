import { source } from "@/lib/docs/source";
import { origin, publicPages } from "@/lib/public-site";

export function GET() {
  const paths = new Set([...publicPages, ...source.getPages().map(page => page.url)]);
  const entries = [...paths].sort().map(path =>
    `  <url><loc>${origin}${encodeURI(path).replaceAll("&", "&amp;")}</loc></url>`
  );
  return new Response([
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries, '</urlset>', '',
  ].join("\n"), { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
