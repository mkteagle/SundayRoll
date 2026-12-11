import type { Metadata } from "next";
import { Suspense } from "react";
import { MediaConsent } from "./media-consent";
import "../activate/activate.css";
import "./connect.css";

export const metadata: Metadata = {
  title: "Connect an app",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ConnectPage() {
  return <main className="tv-activate media-consent">
    <section>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet="/brand/sunday-roll-wordmark-dark.png" />
        <img src="/brand/sunday-roll-wordmark.png" width="198" height="42" alt="SundayRoll" />
      </picture>
      <Suspense fallback={<p role="status">Opening connection request…</p>}>
        <MediaConsent />
      </Suspense>
    </section>
  </main>;
}
