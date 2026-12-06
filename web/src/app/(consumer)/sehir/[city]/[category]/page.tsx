import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getCityCategoryPageData } from "@/lib/seo/cityData";
import { collectionPageJsonLd, breadcrumbJsonLd } from "@/lib/seo/jsonld";
import { JsonLd } from "@/components/seo/JsonLd";
import CityCategoryClient from "./CityCategoryClient";

// City × category page (/sehir/<city>/<category>). Businesses only: a product or
// brand category has no city dimension, so we 301 it to the plain /kategori page
// rather than serve an empty geo page (handled in the component via redirect()).
export async function generateMetadata({
  params,
}: {
  params: Promise<{ city: string; category: string }>;
}): Promise<Metadata> {
  const { city, category } = await params;
  const data = await getCityCategoryPageData(city, category);
  const canonical = `/sehir/${city}/${category}`;

  if (!data.city || !data.category) {
    return { title: "Sayfa bulunamadı", robots: { index: false } };
  }
  // Non-business category redirects in the page; keep its metadata non-indexable.
  if (!data.category.isBusiness) {
    return { title: data.category.name, robots: { index: false }, alternates: { canonical: `/kategori/${category}` } };
  }

  const title = `${data.category.name} — ${data.city.name}`;
  const description = `${data.city.name} şehrindeki ${data.category.name} işletmelerini Bilinç'te keşfedin: doğrulanmış bilgiler ve incelemeler.`;
  return {
    title,
    description,
    // Index only when there's at least one business — empty city×category combos
    // would be thin, near-duplicate pages.
    robots: { index: data.listings.length > 0, follow: true },
    alternates: { canonical },
    openGraph: { type: "website", url: canonical, title, description },
  };
}

export default async function CityCategoryPage({
  params,
}: {
  params: Promise<{ city: string; category: string }>;
}) {
  const { city, category } = await params;
  const data = await getCityCategoryPageData(city, category);

  if (!data.city || !data.category) notFound();
  // Product/brand category under /sehir → 308 permanent redirect to the non-geo
  // page, consolidating the geo URL's ranking signal into /kategori.
  if (!data.category.isBusiness) permanentRedirect(`/kategori/${category}`);

  const path = `/sehir/${city}/${category}`;
  const title = `${data.category.name} — ${data.city.name}`;
  const jsonLd = [
    collectionPageJsonLd(title, path),
    breadcrumbJsonLd([
      { name: "Ana Sayfa", path: "/" },
      { name: data.city.name, path: `/sehir/${city}` },
      { name: data.category.name, path },
    ]),
  ];

  return (
    <>
      <JsonLd data={jsonLd} />
      <CityCategoryClient
        cityName={data.city.name}
        citySlug={data.city.slug}
        categoryName={data.category.name}
        listings={data.listings}
      />
    </>
  );
}
