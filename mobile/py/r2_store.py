#!/usr/bin/env python3
"""Cloudflare R2 writer for REHOSTED image bytes (scaffold — gated, not run yet).

Destination for bytes we cannot hotlink (Mapillary URLs expire; later, moderated
user uploads). R2 is S3-compatible, so boto3 talks to it; a public custom domain
fronts the bucket ($0 egress) so the stored variants are servable directly.

NOTHING here runs until go-live: the only caller is the deferred Mapillary path,
and `--write` stays gated (matches the dry-run discipline in CATALOG.md). The pure
key/url builders are unit-tested; `put_variants` is exercised with a fake client.

Config (py/.env):
  R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET,
  R2_PUBLIC_BASE   e.g. https://img.bilinc.net   (custom domain in front of the bucket)

KVKK note: only CATALOG images (no personal data) go here for now. Before any USER
image lands in R2, the erasure path (delete_account.sql) needs an R2 delete step —
flagged for the other fork.
"""
import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")

ACCOUNT_ID = os.environ.get("R2_ACCOUNT_ID", "")
ACCESS_KEY_ID = os.environ.get("R2_ACCESS_KEY_ID", "")
SECRET_ACCESS_KEY = os.environ.get("R2_SECRET_ACCESS_KEY", "")
BUCKET = os.environ.get("R2_BUCKET", "")
PUBLIC_BASE = os.environ.get("R2_PUBLIC_BASE", "").rstrip("/")

# cache hard: variant keys are content-stable (one key per entity+variant)
CACHE_CONTROL = "public, max-age=31536000, immutable"
CONTENT_TYPE = "image/webp"


def endpoint_url(account_id: str = None) -> str:
    return f"https://{account_id or ACCOUNT_ID}.r2.cloudflarestorage.com"


def variant_key(entity_id: str, variant: str) -> str:
    """Stable object key for one image variant of one catalog entity."""
    return f"catalog/{entity_id}/{variant}.webp"


def public_url(key: str, public_base: str = None) -> str:
    base = (public_base if public_base is not None else PUBLIC_BASE).rstrip("/")
    return f"{base}/{key}"


def _client():  # pragma: no cover - real boto3 client, only at go-live
    import boto3
    return boto3.client(
        "s3",
        endpoint_url=endpoint_url(),
        aws_access_key_id=ACCESS_KEY_ID,
        aws_secret_access_key=SECRET_ACCESS_KEY,
        region_name="auto",
    )


def put_variants(entity_id: str, variants: dict, *, client=None,
                 bucket: str = None, public_base: str = None) -> dict:
    """Upload {variant_name: webp_bytes} -> return {variant_name: public_url}.

    `client` is injectable so tests can pass a fake S3 client (no network/spend).
    """
    client = client or _client()
    bucket = bucket or BUCKET
    urls = {}
    for name, data in variants.items():
        key = variant_key(entity_id, name)
        client.put_object(
            Bucket=bucket, Key=key, Body=data,
            ContentType=CONTENT_TYPE, CacheControl=CACHE_CONTROL,
        )
        urls[name] = public_url(key, public_base)
    return urls
