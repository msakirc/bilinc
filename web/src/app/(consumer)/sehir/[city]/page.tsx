import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCityPageData } from "@/lib/seo/cityData";
import { collectionPageJsonLd, breadcrumbJsonLd } from "@/lib/seo/jsonld";
import { JsonLd } from "@/components/seo/JsonLd";
import CityHubClient from "./CityHubClient";

// City landing page (/sehir/<city>) — a top business directory's biggest organic
// lever is local queries. Businesses only; products/brands have no city. SSR'd:
// metadata + JSON-LD + content all resolved server-side.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ city: string }>;
}): Promise<Metadata> {
  const { city } = await params;
  const data = await getCityPageData(city);
  const canonical = `/sehir/${city}`;

  if (!data.city) {
    return { title: "Şehir bulunamadı", robots: { index: false } };
  }

  const description = `${data.city.name} şehrindeki işletmeleri Bilinç'te keşfedin: doğrulanmış bilgiler, incelemeler ve kategoriye göre arama.`;
  return {
    title: `${data.city.name} işletmeleri`,
    description,
    // Index a city hub only once it actually lists businesses (avoid empty
    // thin pages for sparsely-covered cities).
    robots: { index: data.listings.length > 0, follow: true },
    alternates: { canonical },
    openGraph: { type: "website", url: canonical, title: `${data.city.name} işletmeleri`, description },
  };
}

export default async function CityPage({
  params,
}: {
  params: Promise<{ city: string }>;
}) {
  const { city } = await params;
  const data = await getCityPageData(city);
  if (!data.city) notFound();

  const path = `/sehir/${city}`;
  const jsonLd = [
    collectionPageJsonLd(`${data.city.name} işletmeleri`, path),
    breadcrumbJsonLd([
      { name: "Ana Sayfa", path: "/" },
      { name: data.city.name, path },
    ]),
  ];

  return (
    <>
      <JsonLd data={jsonLd} />
      <CityHubClient
        cityName={data.city.name}
        citySlug={data.city.slug}
        categories={data.categories}
        listings={data.listings}
      />
    </>
  );
}
