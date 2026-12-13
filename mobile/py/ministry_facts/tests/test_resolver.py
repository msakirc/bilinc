from unittest.mock import MagicMock
from ministry_facts.core.resolver import Resolver
from ministry_facts.core.models import MinistryEntry

def _e(**kw):
    base = dict(source="tarim:liste1", firma="Yeni Firma", marka="YeniMarka",
        urun="Peynir", violation="x", category_hint="", province="İstanbul",
        district=None, batch=None, announced_at="2026-03-12", source_url="", raw={})
    base.update(kw); return MinistryEntry(**base)

def _resolver():
    sb, dyn = MagicMock(), MagicMock()
    r = Resolver(supabase=sb, dynamo_table=dyn, write=True)
    r._turso = MagicMock()  # patch module turso writer
    r._dynamo_write = MagicMock()  # patch module dynamo writer (hermetic)
    return r, sb, dyn

def test_reuses_existing_listing_by_source_id():
    r, sb, dyn = _resolver()
    sb.table().select().eq().execute.return_value.data = [{"id": "existing-id"}]
    lid = r.resolve(_e())
    assert lid == "existing-id"
    r._dynamo_write.assert_not_called()  # no create

def test_creates_listing_in_all_three_stores_with_shared_id():
    r, sb, dyn = _resolver()
    # source_id lookup empty -> create path
    sb.table().select().eq().execute.return_value.data = []
    sb.table().upsert().execute.return_value.data = [{"id": "new-uuid"}]
    lid = r.resolve(_e())
    assert lid  # returned id
    assert r._dynamo_write.called       # DynamoDB write (injected writer)
    assert r._turso.called              # Turso write
    # Standalone ministry listing -> 'business' (the hierarchy trigger only allows
    # a parentless listing to be 'business'; brand/product require a parent).
    payload = sb.table().upsert.call_args.args[0]
    assert payload["entity_type"] == "business"

def test_created_standalone_listing_is_business_even_without_marka():
    r, sb, dyn = _resolver()
    sb.table().select().eq().execute.return_value.data = []
    sb.table().upsert().execute.return_value.data = [{"id": "new-uuid"}]
    lid = r.resolve(_e(marka=None))
    assert lid
    payload = sb.table().upsert.call_args.args[0]
    assert payload["entity_type"] == "business"

def test_matched_existing_listing_skips_catalog_create_but_mirrors():
    # A match must NOT create a new catalog listing (no Dynamo/Turso write), but
    # it MUST mirror a Supabase listings row (FK target) — even when only the id
    # is known (gtin tier: last_match is None -> entry-derived fields).
    sb, dyn = MagicMock(), MagicMock()
    sb.table().select().eq().execute.return_value.data = []  # no source_id hit
    from unittest.mock import MagicMock as MM
    matcher = MM(); matcher.match.return_value = "catalog-123"; matcher.last_match = None
    r = Resolver(supabase=sb, dynamo_table=dyn, write=True, matcher=matcher)
    r._turso = MM(); r._dynamo_write = MM()
    lid = r.resolve(_e())   # reuse the module's _e() helper
    assert lid == "catalog-123"
    payload = sb.table().upsert.call_args.args[0]
    assert payload["id"] == "catalog-123"
    assert sb.table().upsert.call_args.kwargs.get("on_conflict") == "id"
    r._dynamo_write.assert_not_called()  # no NEW catalog listing
    r._turso.assert_not_called()
    assert r.last_outcome == "matched"

def test_matched_catalog_listing_mirrors_candidate_fields():
    # Mirror carries the catalog listing's real name/city_code, but the entity_type
    # is coerced to 'business' — a parentless Supabase listing can only be business
    # (the hierarchy trigger rejects standalone brand/product).
    sb, dyn = MagicMock(), MagicMock()
    sb.table().select().eq().execute.return_value.data = []
    from unittest.mock import MagicMock as MM
    matcher = MM(); matcher.match.return_value = "catalog-123"; matcher.last_tier = "gtin"
    matcher.last_match = {"id": "catalog-123", "name": "Acme Peynir",
                          "entity_type": "product", "city_code": "35"}
    r = Resolver(supabase=sb, dynamo_table=dyn, write=True, matcher=matcher)
    r._turso = MM(); r._dynamo_write = MM()
    assert r.resolve(_e()) == "catalog-123"
    payload = sb.table().upsert.call_args.args[0]
    assert payload["id"] == "catalog-123"
    assert payload["name"] == "Acme Peynir"     # candidate name preserved
    assert payload["entity_type"] == "business"  # coerced (trigger-safe)
    assert payload["city_code"] == "35"


def test_match_mirror_skipped_in_dry_run():
    sb, dyn = MagicMock(), MagicMock()
    sb.table().select().eq().execute.return_value.data = []
    from unittest.mock import MagicMock as MM
    matcher = MM(); matcher.match.return_value = "cat-x"; matcher.last_tier = "exact"
    matcher.last_match = {"id": "cat-x", "name": "X", "entity_type": "product"}
    r = Resolver(supabase=sb, dynamo_table=dyn, write=False, matcher=matcher)
    r.resolve(_e())
    sb.table().upsert.assert_not_called()  # dry run never writes


def test_strength_strong_when_match_tier_is_exact():
    sb, dyn = MagicMock(), MagicMock()
    sb.table().select().eq().execute.return_value.data = []
    from unittest.mock import MagicMock as MM
    matcher = MM(); matcher.match.return_value = "cat-1"; matcher.last_tier = "exact"
    r = Resolver(supabase=sb, dynamo_table=dyn, write=True, matcher=matcher)
    r._turso = MM(); r._dynamo_write = MM()
    r.resolve(_e())
    assert r.last_strength == "strong"


def test_strength_weak_when_match_tier_is_fuzzy():
    sb, dyn = MagicMock(), MagicMock()
    sb.table().select().eq().execute.return_value.data = []
    from unittest.mock import MagicMock as MM
    matcher = MM(); matcher.match.return_value = "cat-2"; matcher.last_tier = "fuzzy"
    r = Resolver(supabase=sb, dynamo_table=dyn, write=True, matcher=matcher)
    r._turso = MM(); r._dynamo_write = MM()
    r.resolve(_e())
    assert r.last_strength == "weak"


def test_strength_strong_for_existing_and_created():
    r, sb, dyn = _resolver()
    sb.table().select().eq().execute.return_value.data = [{"id": "existing-id"}]
    r.resolve(_e())
    assert r.last_strength == "strong"        # existing-by-source_id
    r2, sb2, _ = _resolver()
    sb2.table().select().eq().execute.return_value.data = []
    sb2.table().upsert().execute.return_value.data = [{"id": "new-uuid"}]
    r2.resolve(_e())
    assert r2.last_strength == "strong"        # we created our own listing


class _FakeCat:
    def __init__(self, result):
        self.result = result
    def resolve(self, hint):
        return self.result


def test_created_listing_gets_category_when_resolver_matches():
    sb, dyn = MagicMock(), MagicMock()
    sb.table().select().eq().execute.return_value.data = []
    sb.table().upsert().execute.return_value.data = [{"id": "new-uuid"}]
    cat = {"id": "cat-7", "slug": "sut-urunleri", "name": "Süt Ürünleri"}
    r = Resolver(supabase=sb, dynamo_table=dyn, write=True,
                 category_resolver=_FakeCat(cat))
    r._turso = MagicMock(); r._dynamo_write = MagicMock()
    lid = r.resolve(_e(category_hint="Süt ve Süt Ürünleri"))
    assert lid
    assert r._dynamo_write.call_args.args[2] == "sut-urunleri"   # slug to dynamo
    assert r._turso.call_args.args[1] == "sut-urunleri"          # slug to turso
    lc = [c.args[0] for c in sb.table("listing_categories").insert.call_args_list if c.args]
    assert lc and lc[0]["category_id"] == "cat-7" and lc[0]["listing_id"]


def test_created_listing_no_category_when_unresolved():
    sb, dyn = MagicMock(), MagicMock()
    sb.table().select().eq().execute.return_value.data = []
    sb.table().upsert().execute.return_value.data = [{"id": "new-uuid"}]
    r = Resolver(supabase=sb, dynamo_table=dyn, write=True,
                 category_resolver=_FakeCat(None))
    r._turso = MagicMock(); r._dynamo_write = MagicMock()
    r.resolve(_e(category_hint="Bilinmeyen Grup"))
    assert r._dynamo_write.call_args.args[2] is None             # no slug
    sb.table().insert.assert_not_called()                        # no listing_categories link


def test_dry_run_writes_nothing():
    sb, dyn = MagicMock(), MagicMock()
    r = Resolver(supabase=sb, dynamo_table=dyn, write=False)
    r._turso = MagicMock()
    r._dynamo_write = MagicMock()
    sb.table().select().eq().execute.return_value.data = []
    lid = r.resolve(_e())
    assert lid is None
    r._dynamo_write.assert_not_called()
    sb.table().upsert.assert_not_called()
