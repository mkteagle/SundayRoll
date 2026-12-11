import type { Metadata } from "next";
import Link from "next/link";
import { eventCategories, eventCategoryURL } from "@/components/kx/album-card";
import { NavIcon } from "@/components/kx/icons";

export const metadata: Metadata = { title: "Categories" };

const groups = [
  { title: "Events", links: Object.entries(eventCategories).map(([id, label]) => ({ label, href: eventCategoryURL(id) })) },
  {
    title: "Photography",
    links: [
      { label: "Professional Photos", href: "/gallery/professional" },
      { label: "Favorites", href: "/favorites" },
      { label: "Videos", href: "/videos" },
      { label: "Live Photos", href: "/live-photos" },
    ],
  },
  {
    title: "Subjects and places",
    links: [
      { label: "People", href: "/people" },
      { label: "Pets and animals", href: "/animals" },
      { label: "Locations", href: "/locations" },
      { label: "Landmarks", href: "/landmarks" },
      { label: "Vehicles", href: "/vehicles" },
      { label: "Objects", href: "/objects" },
      { label: "Colors", href: "/colors" },
    ],
  },
  {
    title: "Library tools",
    links: [
      { label: "Timeline", href: "/timeline" },
      { label: "Shared", href: "/shares" },
      { label: "People together", href: "/together" },
      { label: "Duplicates", href: "/duplicates" },
      { label: "Activity", href: "/activity" },
    ],
  },
];

export default function CategoriesPage() {
  return (
    <main className="kx-page kx-categories-page">
      <h1 className="kx-title">Categories</h1>
      {groups.map(({ title, links }) => (
        <section className="kx-category-section" key={title}>
          <h2>{title}</h2>
          <ul className="kx-category-links">
            {links.map(({ label, href }) => (
              <li key={href}>
                <Link href={href} prefetch={false}>
                  {label}
                  <NavIcon d="M9 6l6 6-6 6" size={15} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
