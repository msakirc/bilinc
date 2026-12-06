import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Default social-share image for the whole site (WhatsApp / X / Slack unfurls).
// We render the brand WORDMARK image only — no live text — so there is no
// dependency on a Turkish-glyph font in Satori (the wordmark already contains
// "Bilinç" with its ç). Statically generated at build time.
export const alt = "Bilinç — Türkiye'nin inceleme ve doğrulama platformu";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image() {
  const logo = await readFile(join(process.cwd(), "public", "logo.png"));
  const logoSrc = Uint8Array.from(logo).buffer;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#ffffff",
          borderBottom: "20px solid #1B4D3E",
        }}
      >
        {/* @ts-expect-error Satori accepts ArrayBuffer/typed arrays for <img src> at runtime */}
        <img src={logoSrc} width={760} />
      </div>
    ),
    { ...size },
  );
}
