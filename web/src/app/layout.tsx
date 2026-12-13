import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { I18nProvider } from "@/i18n/I18nProvider";
import { LOCALE_COOKIE, resolveLocale } from "@/i18n/config";
import { fraunces, inter } from "./fonts";
import { SITE_NAME, SITE_URL } from "@/lib/seo/site";
import { siteJsonLd } from "@/lib/seo/jsonld";
import { JsonLd } from "@/components/seo/JsonLd";
import { DemoBanner } from "@/components/ui/DemoBanner";

const DESCRIPTION = "Türkiye'nin evrensel inceleme ve doğrulama platformu";

export const metadata: Metadata = {
  // IDN host auto-punycodes to https://xn--bilin-2ra.net/ — safe to pass directly.
  metadataBase: new URL(SITE_URL),
  // `default` is the home/fallback title; child pages set `title` and inherit
  // the "<page> · Bilinç" template for free (overridable with title.absolute).
  title: {
    default: `${SITE_NAME} — Gerçekleri Keşfet`,
    template: `%s · ${SITE_NAME}`,
  },
  description: DESCRIPTION,
  applicationName: SITE_NAME,
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "tr_TR",
    url: "/",
    title: `${SITE_NAME} — Gerçekleri Keşfet`,
    description: DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_NAME} — Gerçekleri Keşfet`,
    description: DESCRIPTION,
  },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value);

  return (
    <html lang={locale} suppressHydrationWarning className={`${fraunces.variable} ${inter.variable}`}>
      <body className="min-h-screen bg-bilinc-bg text-bilinc-text antialiased">
        <JsonLd data={siteJsonLd()} />
        <I18nProvider initialLocale={locale}>
          <DemoBanner />
          {children}
        </I18nProvider>
      </body>
    </html>
  );
}
