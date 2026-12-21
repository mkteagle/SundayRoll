import posthog from "posthog-js";
import { isPublicPage } from "./public-site";

export function initPostHog() {
  if (typeof window === "undefined") return;
  if (posthog.__loaded) return;
  // The return URL for this sign-in contains the app's OAuth correlation state.
  const location = new URL(window.location.href);
  const returnPath = location.searchParams.get("return")?.split("?")[0];
  if (location.pathname === "/connect" || (location.pathname === "/login" && returnPath === "/connect")) return;

  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) return;

  posthog.init(key, {
    api_host: "https://us.i.posthog.com",
    person_profiles: "identified_only",
    // Enable field metrics for public visits only, even when the shared
    // PostHog project defaults to network timing alone.
    capture_performance: {
      web_vitals: isPublicPage(location.pathname),
    },
    before_send(event) {
      if (event?.event === "$web_vitals" && !isPublicPage(window.location.pathname)) return null;
      return event;
    },
    capture_pageview: true,
    capture_pageleave: true,
    autocapture: true,
  });
}

export { posthog };
