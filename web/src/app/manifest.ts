import type { MetadataRoute } from "next";

// PWA manifest. Icons point at the existing brand wordmark + favicon; dedicated
// maskable 192/512 PNGs are a follow-up once real assets exist (the wordmark is
// wide, not a square app icon). theme_color = brand green (--brand #1B4D3E).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Bilinç — Gerçekleri Keşfet",
    short_name: "Bilinç",
    description: "Türkiye'nin evrensel inceleme ve doğrulama platformu",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#1B4D3E",
    lang: "tr",
    icons: [
      { src: "/logo.png", sizes: "any", type: "image/png" },
      { src: "/favicon.ico", sizes: "any", type: "image/x-icon" },
    ],
  };
}
