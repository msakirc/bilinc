import type { Metadata } from "next";

// Search is a query-result surface — no-index (query pages add no unique
// indexable value and would dilute crawl budget). The page itself stays a
// client component; metadata lives here in the server layout segment.
export const metadata: Metadata = {
  title: "Ara",
  description: "Bilinç'te işletme, ürün ve markaları arayın.",
  robots: { index: false, follow: true },
  alternates: { canonical: "/ara" },
};

export default function AraLayout({ children }: { children: React.ReactNode }) {
  return children;
}
