import type { Metadata } from "next";
import { getCategoryName, getCategoryPageData } from "@/lib/seo/categoryData";
import { collectionPageJsonLd, breadcrumbJsonLd } from "@/lib/seo/jsonld";
import { JsonLd } from "@/components/seo/JsonLd";
import CategoryDetailClient from "./CategoryDetailClient";

// Server segment: resolve the category's Turkish name for title/canonical/JSON-LD,
// then render the interactive client child. Name lookup is request-cached.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const canonical = `/kategori/${slug}`;
  const name = await getCategoryName(slug);

  if (!name) {
    return { alternates: { canonical } };
  }

  const description = `${name} kategorisindeki işletme, ürün ve markaları Bilinç'te keşfedin; doğrulanmış bilgileri ve incelemeleri görün.`;
  return {
    title: name,
    description,
    alternates: { canonical },
    openGraph: { type: "website", url: canonical, title: name, description },
  };
}

export default async function CategoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const path = `/kategori/${slug}`;
  // SSR the visible content (subcategories + listings) so it ships in the
  // initial HTML; name from the same load, with the static fallback behind it.
  const data = await getCategoryPageData(slug);
  const name = data.category?.name ?? (await getCategoryName(slug));

  const jsonLd = name
    ? [
        collectionPageJsonLd(name, path),
        breadcrumbJsonLd([
          { name: "Ana Sayfa", path: "/" },
          { name, path },
        ]),
      ]
    : null;

  return (
    <>
      {jsonLd && <JsonLd data={jsonLd} />}
      <CategoryDetailClient
        // Remount on slug change: the client seeds state from props once, so
        // same-route subcategory navigation must reset it (else stale parent data).
        key={slug}
        initialCategory={data.category}
        initialSubcategories={data.subcategories}
        initialListings={data.listings}
      />
    </>
  );
}
