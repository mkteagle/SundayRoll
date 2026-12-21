export const origin = "https://sundayroll.app";
export const publicPages = ["/", "/demo", "/privacy", "/terms"];

export function isPublicPage(path: string) {
  return publicPages.includes(path) || path === "/docs" || path.startsWith("/docs/") ||
    path.startsWith("/demo/") || path === "/robots.txt" || path === "/sitemap.xml";
}

export function pageMetadata(path: string, title: string, description: string) {
  const url = origin + path;
  return {
    title: { absolute: title.includes("SundayRoll") ? title : title + " | SundayRoll" }, description,
    alternates: { canonical: url },
    openGraph: { type: "website" as const, url, title, description, siteName: "SundayRoll",
      images: [origin + "/brand/sunday-roll-icon.png"] },
    twitter: { card: "summary" as const, title, description },
  };
}
