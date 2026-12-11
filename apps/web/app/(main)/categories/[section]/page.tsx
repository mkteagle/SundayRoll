import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NavIcon } from "@/components/kx/icons";
import { getCategorySection } from "@/lib/category-navigation";

type Props = { params: Promise<{ section: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const category = getCategorySection((await params).section);
  return { title: category?.title ?? "Categories" };
}

export default async function CategorySectionPage({ params }: Props) {
  const category = getCategorySection((await params).section);
  if (!category) notFound();

  return (
    <main className="kx-page kx-categories-page">
      <div className="kx-category-container">
        <Link href="/categories" className="kx-category-back" prefetch={false}>← Categories</Link>
        <header className="kx-category-header">
          <h1 className="kx-title">{category.title}</h1>
        </header>
        <ul className="kx-category-destinations" role="list">
          {category.links.map(({ href, label, description }) => (
            <li key={href}>
              <Link href={href} prefetch={false}>
                <span><strong>{label}</strong><small>{description}</small></span>
                <NavIcon d="M9 6l6 6-6 6" size={16} />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
