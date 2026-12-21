import { PublicAnalytics } from "@/components/public-analytics";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: {
    default: "Sunday Roll — Private Family Photo Library",
    template: "%s | Sunday Roll",
  },
  description: "A calmer home for family photos, with people, places, and moments organized for the whole household.",
  metadataBase: new URL(process.env.NEXT_PUBLIC_BASE_URL || "https://sundayroll.app"),
  openGraph: {
    type: "website",
    siteName: "Sunday Roll",
    title: "Sunday Roll — Private Family Photo Library",
    description: "A calmer home for family photos, with people, places, and moments organized for the whole household.",
    url: process.env.NEXT_PUBLIC_BASE_URL || "https://sundayroll.app",
    images: [{ url: "/brand/sunday-roll-icon.png", width: 192, height: 192, alt: "Sunday Roll" }],
  },
  twitter: {
    card: "summary",
    title: "Sunday Roll — Private Family Photo Library",
    description: "A calmer home for family photos.",
  },
  icons: {
    icon: [
      { url: "/brand/sunday-roll-icon.png", sizes: "192x192", type: "image/png" },
      { url: "/brand/sunday-roll-icon-dark.png", sizes: "192x192", type: "image/png", media: "(prefers-color-scheme: dark)" },
    ],
    apple: "/brand/sunday-roll-icon.png",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // The boot scripts in (main)/layout.tsx stamp data-theme and
    // data-sidebar onto <html> before first paint, so the server markup
    // cannot match. Without this React reports the mismatch as one it
    // "won't patch up" and abandons hydration of the tree: the client
    // component never renders, so every screen sticks on its server-
    // rendered skeleton and no query ever runs.
    <html lang="en" suppressHydrationWarning>
      <body>{children}<PublicAnalytics /></body>
    </html>
  );
}
