import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PutObjectCommand } from "@aws-sdk/client-s3";

// R2 (Cloudflare, S3-compatible) writer for Handoff-C Task 5: on admin approve we
// copy the moderated Supabase upload's bytes to R2 and repoint the served url at
// the $0-egress public domain. Mirrors mobile/py/r2_store.py (endpoint/url/cache).

import { r2Endpoint, r2PublicUrl, r2Configured, putToR2 } from "./r2";

const R2_ENV = {
  R2_ACCOUNT_ID: "acc123",
  R2_ACCESS_KEY_ID: "ak",
  R2_SECRET_ACCESS_KEY: "sk",
  R2_BUCKET: "bilinc-images",
  R2_PUBLIC_BASE: "https://img.example.net",
};

beforeEach(() => {
  for (const [k, v] of Object.entries(R2_ENV)) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

describe("r2Endpoint", () => {
  it("builds the account-scoped R2 S3 endpoint", () => {
    expect(r2Endpoint("acc123")).toBe("https://acc123.r2.cloudflarestorage.com");
  });
});

describe("r2PublicUrl", () => {
  it("joins the public base and key", () => {
    expect(r2PublicUrl("listings/l1/1.webp")).toBe("https://img.example.net/listings/l1/1.webp");
  });

  it("tolerates a trailing slash on the base and a leading slash on the key (no doubling)", () => {
    expect(r2PublicUrl("/listings/l1/1.webp", "https://img.example.net/")).toBe(
      "https://img.example.net/listings/l1/1.webp",
    );
  });
});

describe("r2Configured", () => {
  it("is true when every R2_* var is present", () => {
    expect(r2Configured()).toBe(true);
  });

  it("is false when any R2_* var is missing", () => {
    vi.stubEnv("R2_BUCKET", "");
    expect(r2Configured()).toBe(false);
  });
});

describe("putToR2", () => {
  it("sends a PutObjectCommand with immutable cache + the given key/body/content-type", async () => {
    const send = vi.fn().mockResolvedValue({});
    const body = new Uint8Array([1, 2, 3]);
    await putToR2(body, "listings/l1/1.webp", "image/webp", {
      client: { send } as unknown as NonNullable<Parameters<typeof putToR2>[3]>["client"],
    });
    expect(send).toHaveBeenCalledTimes(1);
    const cmd = send.mock.calls[0][0];
    expect(cmd).toBeInstanceOf(PutObjectCommand);
    expect(cmd.input).toMatchObject({
      Bucket: "bilinc-images",
      Key: "listings/l1/1.webp",
      Body: body,
      ContentType: "image/webp",
      CacheControl: "public, max-age=31536000, immutable",
    });
  });

  it("propagates a client send failure (caller decides not to approve)", async () => {
    const send = vi.fn().mockRejectedValue(new Error("r2 down"));
    await expect(
      putToR2(new Uint8Array([1]), "k", "image/webp", {
        client: { send } as unknown as NonNullable<Parameters<typeof putToR2>[3]>["client"],
      }),
    ).rejects.toThrow("r2 down");
  });
});
