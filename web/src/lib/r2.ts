import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

// Cloudflare R2 (S3-compatible) writer — server-only. Destination for moderated
// storefront (listing) photo bytes on admin approve: we copy the Supabase upload
// to R2 and serve it from the $0-egress public domain (R2_PUBLIC_BASE). Mirrors
// mobile/py/r2_store.py (endpoint / public-url / immutable cache). Reads secrets
// from process.env (server Lambda only — NOT NEXT_PUBLIC_, never in the client
// bundle). Config: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
// R2_BUCKET, R2_PUBLIC_BASE.

// Content-stable object keys (one key per listing-photo path) → cache hard.
const CACHE_CONTROL = "public, max-age=31536000, immutable";

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBase: string;
}

export function r2Config(): R2Config {
  return {
    accountId: process.env.R2_ACCOUNT_ID ?? "",
    accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
    bucket: process.env.R2_BUCKET ?? "",
    publicBase: (process.env.R2_PUBLIC_BASE ?? "").replace(/\/+$/, ""),
  };
}

export function r2Endpoint(accountId: string): string {
  return `https://${accountId}.r2.cloudflarestorage.com`;
}

export function r2PublicUrl(key: string, publicBase = r2Config().publicBase): string {
  return `${publicBase.replace(/\/+$/, "")}/${key.replace(/^\/+/, "")}`;
}

// True only when every credential/config var is present — the approve route uses
// this to fail loud (rather than uploading to a half-configured client) so a
// missing SST secret can't silently drop bytes.
export function r2Configured(): boolean {
  const c = r2Config();
  return Boolean(c.accountId && c.accessKeyId && c.secretAccessKey && c.bucket && c.publicBase);
}

export function getR2Client(cfg: R2Config = r2Config()): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: r2Endpoint(cfg.accountId),
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
}

// Upload one object. `client` is injectable so tests pass a fake S3 client (no
// network / no spend). Throws on failure — the caller must NOT approve the photo
// if the bytes didn't land in R2.
export async function putToR2(
  body: Uint8Array,
  key: string,
  contentType: string,
  opts: { client?: Pick<S3Client, "send">; bucket?: string } = {},
): Promise<void> {
  const cfg = r2Config();
  const client = opts.client ?? getR2Client(cfg);
  await client.send(
    new PutObjectCommand({
      Bucket: opts.bucket ?? cfg.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: CACHE_CONTROL,
    }),
  );
}
