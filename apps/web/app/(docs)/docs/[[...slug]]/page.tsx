import { DocsTabTitle } from '@/components/docs-title';
import { pageMetadata, origin } from '@/lib/public-site';
import { source } from '@/lib/docs/source';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from 'fumadocs-ui/layouts/docs/page';
import { notFound } from 'next/navigation';
import { getMDXComponents } from '@/components/docs-mdx';
import type { Metadata } from 'next';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { cacheLife } from 'next/cache';

export default async function Page(props: { params: Promise<{ slug?: string[] }> }) {
  const params = await props.params;
  return <CachedArticle slug={params.slug} />;
}

async function CachedArticle({ slug }: { slug?: string[] }) {
  'use cache';
  cacheLife('max');
  const page = source.getPage(slug);
  if (!page) notFound();

  const MDX = page.data.body;

  return (
    <DocsPage toc={page.data.toc} full={page.data.full}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
        '@context': 'https://schema.org', '@type': 'TechArticle',
        headline: page.data.title, description: page.data.description, url: origin + page.url,
      }).replace(/</g, '\\u003c') }} />
      <DocsTabTitle title={page.data.title} />
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX
          components={getMDXComponents({
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(
  props: { params: Promise<{ slug?: string[] }> }
): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  return { ...pageMetadata(page.url, page.data.title, page.data.description ?? 'SundayRoll documentation'), title: page.data.title };
}
