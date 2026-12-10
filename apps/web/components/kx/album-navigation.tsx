import Link from "next/link";

const views = [
  { label: "Albums", href: "/albums" },
  { label: "Events", href: "/albums/events" },
] as const;

export function AlbumNavigation({ active }: { active: "Albums" | "Events" }) {
  return (
    <nav className="kx-album-navigation" aria-label="Album views">
      {views.map(({ href, label }) => (
        <Link key={href} href={href} prefetch={false}
          className={`kx-chip${label === active ? " is-active" : ""}`}
          aria-current={label === active ? "page" : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
