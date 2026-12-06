"""Tests for r2_store pure helpers + put_variants with a fake S3 client.

No network, no R2, no spend — the boto3 client is injected.
"""
import r2_store as r2


def test_variant_key_is_stable_per_entity_and_variant():
    assert r2.variant_key("abc123", "card") == "catalog/abc123/card.webp"


def test_public_url_joins_base_and_key_without_double_slash():
    assert r2.public_url("catalog/x/thumb.webp", public_base="https://img.bilinc.net/") == \
        "https://img.bilinc.net/catalog/x/thumb.webp"


def test_endpoint_url_uses_account_id():
    assert r2.endpoint_url("acct9") == "https://acct9.r2.cloudflarestorage.com"


class _FakeS3:
    def __init__(self):
        self.puts = []

    def put_object(self, **kw):
        self.puts.append(kw)


def test_put_variants_uploads_each_and_returns_public_urls():
    fake = _FakeS3()
    variants = {"thumb": b"a", "card": b"bb"}
    urls = r2.put_variants(
        "ent1", variants, client=fake, bucket="mybucket",
        public_base="https://img.bilinc.net",
    )
    assert urls == {
        "thumb": "https://img.bilinc.net/catalog/ent1/thumb.webp",
        "card": "https://img.bilinc.net/catalog/ent1/card.webp",
    }
    # both uploaded with webp content-type + immutable cache
    assert len(fake.puts) == 2
    for p in fake.puts:
        assert p["Bucket"] == "mybucket"
        assert p["ContentType"] == "image/webp"
        assert "immutable" in p["CacheControl"]
    keys = {p["Key"] for p in fake.puts}
    assert keys == {"catalog/ent1/thumb.webp", "catalog/ent1/card.webp"}
