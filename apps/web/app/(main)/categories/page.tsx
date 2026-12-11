import type { Metadata } from "next";
import Link from "next/link";
import { CategoryCover } from "@/components/kx/category-cover";
import { NavIcon } from "@/components/kx/icons";
import { categorySections, featuredEventLinks } from "@/lib/category-navigation";

export const metadata: Metadata = { title: "Categories" };

export default function CategoriesPage() {
  return (
    <main className="kx-page kx-categories-page">
      <div className="kx-category-container">
        <header className="kx-category-header">
          <h1 className="kx-title">Categories</h1>
          <p className="kx-lede">Explore your library by what you remember.</p>
        </header>
        <ul className="kx-category-cards" role="list">
          {categorySections.map(({ id, title, description, href }) => (
            <li key={id} className="kx-category-card" data-category={id}>
              <Link href={href} prefetch={false} className="kx-category-card-link" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}>
                <CategoryCover section={id} />
                <div className="kx-category-card-copy">
                  <div>
                    <h2 id={`${id}-title`}>{title}</h2>
                    <p id={`${id}-description`}>{description}</p>
                  </div>
                  <span className="kx-category-arrow"><NavIcon d="M9 6l6 6-6 6" size={16} /></span>
                </div>
              </Link>
              {id === "events" && (
                <ul className="kx-category-quicklinks" role="list" aria-label="Featured event types">
                  {featuredEventLinks.map(({ href, label }) => (
                    <li key={href}><Link href={href} prefetch={false}>{label}</Link></li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
