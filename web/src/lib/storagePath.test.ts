import { describe, it, expect } from "vitest";
import { storagePathFromPublicUrl } from "./storagePath";

describe("storagePathFromPublicUrl", () => {
  it("recovers the in-bucket path from a public Supabase URL", () => {
    expect(
      storagePathFromPublicUrl(
        "https://sb.co/storage/v1/object/public/listing-photos/listings/l1/1.webp",
        "listing-photos",
      ),
    ).toBe("listings/l1/1.webp");
  });

  it("url-decodes the path", () => {
    expect(
      storagePathFromPublicUrl(
        "https://sb.co/storage/v1/object/public/listing-photos/listings/l1/a%20b.webp",
        "listing-photos",
      ),
    ).toBe("listings/l1/a b.webp");
  });

  it("returns null for an external hotlink (not this bucket)", () => {
    expect(
      storagePathFromPublicUrl("https://panoramax.openstreetmap.fr/api/pic/abc/sd.jpg", "listing-photos"),
    ).toBeNull();
    expect(
      storagePathFromPublicUrl("https://sb.co/storage/v1/object/public/review-photos/r/1.webp", "listing-photos"),
    ).toBeNull();
  });
});
