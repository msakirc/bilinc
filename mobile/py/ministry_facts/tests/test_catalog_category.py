"""Map a ministry product-group string to a LIVE catalog category.

Taxonomy-agnostic: matches the product_group against whatever category names
are live (fetched at runtime), with prefix-aware token overlap so Turkish
plural/suffix variants (Yağlar~Yağ, Süt Ürünleri~Süt) still match.
"""
from ministry_facts.core.catalog_category import CategoryResolver

CATS = [
    {"id": "c-sut", "slug": "sut-urunleri", "name": "Süt Ürünleri"},
    {"id": "c-et", "slug": "et-protein", "name": "Et & Protein"},
    {"id": "c-yag", "slug": "bitkisel-yag", "name": "Bitkisel Yağ"},
    {"id": "c-toy", "slug": "oyuncak", "name": "Oyuncak"},
]


def _r(cats=CATS):
    return CategoryResolver(lambda: cats)


def test_matches_dairy_group():
    assert _r().resolve("Süt ve Süt Ürünleri")["id"] == "c-sut"


def test_matches_meat_group_despite_short_token():
    assert _r().resolve("Et ve Et Ürünleri")["id"] == "c-et"


def test_matches_plural_variant_via_prefix():
    # "Yağlar" (plural) must still hit category "Bitkisel Yağ" (singular).
    assert _r().resolve("Bitkisel Yağlar")["id"] == "c-yag"


def test_matches_single_word_group():
    assert _r().resolve("Oyuncak")["id"] == "c-toy"


def test_unknown_group_returns_none():
    assert _r().resolve("Arıcılık Ürünleri") is None   # no bee category live
    assert _r().resolve("titck:113") is None


def test_empty_or_none_returns_none():
    assert _r().resolve("") is None
    assert _r().resolve(None) is None


def test_generic_only_group_returns_none():
    # nothing distinctive left after dropping generic nouns
    assert _r().resolve("Ürünleri") is None


def test_categories_fetched_once_and_cached():
    calls = {"n": 0}
    def f():
        calls["n"] += 1
        return CATS
    r = CategoryResolver(f)
    r.resolve("Süt Ürünleri")
    r.resolve("Et ve Et Ürünleri")
    assert calls["n"] == 1
