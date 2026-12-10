import type { Metadata } from "next";
import { ActivateTV } from "./activate-tv";
import "./activate.css";

export const metadata: Metadata = {
  title: "Activate Apple TV",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ActivatePage() {
  return <main className="tv-activate">
    <section aria-labelledby="tv-activate-title">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet="/brand/sunday-roll-wordmark-dark.png" />
        <img src="/brand/sunday-roll-wordmark.png" width="198" height="42" alt="Sunday Roll" />
      </picture>
      <ActivateTV />
    </section>
  </main>;
}
