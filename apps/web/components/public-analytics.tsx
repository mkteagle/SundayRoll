"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { isPublicPage } from "@/lib/public-site";

const actions = new Map([
  ["/demo", "demo_open"],
  ["/docs/getting-started/installation", "setup_open"],
  ["/docs/self-hosting/nas", "nas_guide_open"],
  ["https://teag.me/r/9Ltt9LRG", "ios_store_open"],
]);

export function PublicAnalytics() {
  const path = usePathname();
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!isPublicPage(path)) {
      last.current = null;
      return;
    }
    let active = true;
    const analytics = import("@/lib/posthog").then(({ initPostHog, posthog }) => {
      if (!active) return;
      initPostHog();
      if (!posthog.__loaded) return;
      if (last.current !== path) {
        last.current = path;
        posthog.capture("public_page_view", { path });
      }
      return posthog;
    });
    function onClick(event: MouseEvent) {
      const link = event.target instanceof Element && event.target.closest("a");
      if (!link) return;
      const action = actions.get(link.getAttribute("href") ?? "");
      if (action) void analytics.then(client => client?.capture(action, { source_path: path }, { send_instantly: true }));
    }
    // Capture before client navigation replaces the source route and its listener.
    document.addEventListener("click", onClick, true);
    return () => {
      active = false;
      document.removeEventListener("click", onClick, true);
    };
  }, [path]);
  return null;
}
