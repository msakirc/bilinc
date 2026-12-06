from unittest.mock import MagicMock
from ministry_facts.core.injector import Injector
from ministry_facts.core.models import MinistryEntry

SYS = "00000000-0000-0000-0000-000000000001"

def _e(**kw):
    base = dict(source="tarim:liste1", firma="Acme", marka="Acme", urun="Peynir",
        violation="Bitkisel yağ", category_hint="", province="İstanbul",
        district=None, batch="L1", announced_at="2026-03-12",
        source_url="http://x", raw={}); base.update(kw)
    return MinistryEntry(**base)

def test_skips_when_external_key_already_present():
    sb = MagicMock()
    sb.table().select().eq().eq().execute.return_value.data = [{"id": "fs1"}]
    inj = Injector(supabase=sb, system_user_id=SYS, write=True)
    assert inj.inject(_e(), "listing-1") == "skipped"
    sb.table().insert.assert_not_called()

def test_inserts_fact_and_fact_source_with_explicit_listing_name():
    sb = MagicMock()
    sb.table().select().eq().eq().execute.return_value.data = []
    sb.table().select().eq().execute.return_value.data = []  # facts-by-listing: none
    sb.table().insert().execute.return_value.data = [{"id": "fact-1"}]
    inj = Injector(supabase=sb, system_user_id=SYS, write=True, listing_name="Acme")
    res = inj.inject(_e(), "listing-1")
    assert res == "inserted"
    payloads = [c.args[0] for c in sb.table().insert.call_args_list if c.args]
    fact_payload = payloads[0]
    assert fact_payload["listing_name"] == "Acme"
    assert fact_payload["verification_status"] == "verified"
    assert fact_payload["user_id"] == SYS

def test_deletes_fact_when_fact_sources_insert_fails():
    sb = MagicMock()
    sb.table().select().eq().eq().execute.return_value.data = []
    sb.table().select().eq().execute.return_value.data = []  # facts-by-listing: none
    # MagicMock returns the same child regardless of table() args, so insert()
    # is shared between the facts and fact_sources calls. First ins().execute()
    # (facts) succeeds, second (fact_sources) raises.
    res = MagicMock()
    res.data = [{"id": "fact-1"}]
    sb.table().insert().execute.side_effect = [res, RuntimeError("boom")]
    inj = Injector(supabase=sb, system_user_id=SYS, write=True)
    import pytest
    with pytest.raises(RuntimeError):
        inj.inject(_e(), "listing-1")
    # compensating delete must have been issued (on facts)
    sb.table().delete.assert_called()
    sb.table().delete().eq.assert_called_with("id", "fact-1")

def test_weak_match_lands_as_needs_review_without_truth_guarantee():
    sb = MagicMock()
    sb.table().select().eq().eq().execute.return_value.data = []
    sb.table().select().eq().execute.return_value.data = []  # facts-by-listing: none
    sb.table().insert().execute.return_value.data = [{"id": "fact-9"}]
    inj = Injector(supabase=sb, system_user_id=SYS, write=True, listing_name="Acme",
                   verification_status="needs_review", truth_guarantee=False)
    assert inj.inject(_e(), "listing-1") == "inserted"
    fact_payload = [c.args[0] for c in sb.table().insert.call_args_list if c.args][0]
    assert fact_payload["verification_status"] == "needs_review"
    assert fact_payload["truth_guarantee"] is False


def test_defaults_remain_verified_and_guaranteed():
    sb = MagicMock()
    sb.table().select().eq().eq().execute.return_value.data = []
    sb.table().select().eq().execute.return_value.data = []  # facts-by-listing: none
    sb.table().insert().execute.return_value.data = [{"id": "fact-10"}]
    inj = Injector(supabase=sb, system_user_id=SYS, write=True)
    inj.inject(_e(), "listing-1")
    fact_payload = [c.args[0] for c in sb.table().insert.call_args_list if c.args][0]
    assert fact_payload["verification_status"] == "verified"
    assert fact_payload["truth_guarantee"] is True


def test_dry_run_no_writes():
    sb = MagicMock()
    sb.table().select().eq().eq().execute.return_value.data = []
    inj = Injector(supabase=sb, system_user_id=SYS, write=False)
    assert inj.inject(_e(), "listing-1") == "dry"
    sb.table().insert.assert_not_called()


def test_dedupes_to_existing_equivalent_fact_on_same_listing():
    sb = MagicMock()
    # fact_sources dup-check (two eq): no prior record for this source/key
    sb.table().select().eq().eq().execute.return_value.data = []
    # facts-by-listing query (one eq): an existing equivalent fact whose
    # statement embeds both the entry's violation and product.
    existing_stmt = ("Acme — Peynir: Bitkisel yağ. "
                     "(Kaynak: T.C. Tarım ve Orman Bakanlığı, 10.03.2026)")
    sb.table().select().eq().execute.return_value.data = [
        {"id": "existing-fact-7", "statement": existing_stmt}]
    inj = Injector(supabase=sb, system_user_id=SYS, write=True)
    # Same content, different source list -> would dodge the (source, key) check.
    res = inj.inject(_e(source="tarim:saglik"), "listing-1")
    assert res == "deduped"
    # MagicMock shares the insert() child across table("facts") and
    # table("fact_sources"), so we inspect payload shapes instead. A facts row
    # carries "statement"/"user_id"; a fact_sources row carries "fact_id".
    insert_payloads = [c.args[0] for c in sb.table().insert.call_args_list if c.args]
    # No NEW fact row was created (no facts-shaped payload).
    assert not any("user_id" in p for p in insert_payloads)
    # Exactly one fact_sources row WAS recorded, pointing at the existing fact id.
    fs_payloads = [p for p in insert_payloads if "fact_id" in p]
    assert len(fs_payloads) == 1
    assert fs_payloads[0]["fact_id"] == "existing-fact-7"
    assert fs_payloads[0]["source"] == "tarim:saglik"


def test_does_not_dedupe_different_product_same_listing():
    sb = MagicMock()
    sb.table().select().eq().eq().execute.return_value.data = []
    # Existing fact on the same listing, SAME generic violation but a DIFFERENT
    # product -> must NOT collapse; a new fact is created instead.
    existing_stmt = ("Acme — Zeytinyağı: Bitkisel yağ. "
                     "(Kaynak: T.C. Tarım ve Orman Bakanlığı, 10.03.2026)")
    sb.table().select().eq().execute.return_value.data = [
        {"id": "existing-fact-8", "statement": existing_stmt}]
    sb.table().insert().execute.return_value.data = [{"id": "fact-new"}]
    inj = Injector(supabase=sb, system_user_id=SYS, write=True)
    res = inj.inject(_e(urun="Peynir"), "listing-1")
    assert res == "inserted"


def test_dedupes_grammage_variant_of_same_product():
    # The exact reported bug: "1000G" already present, "1KG" arrives -> one fact.
    sb = MagicMock()
    sb.table().select().eq().eq().execute.return_value.data = []
    existing_stmt = ("İzgül — Kaşar Peyniri 1000G: Eritme Tuzu. "
                     "(Kaynak: T.C. Tarım ve Orman Bakanlığı, 10.03.2026)")
    sb.table().select().eq().execute.return_value.data = [
        {"id": "existing-fact-11", "statement": existing_stmt}]
    inj = Injector(supabase=sb, system_user_id=SYS, write=True)
    res = inj.inject(_e(marka="İzgül", firma="İzgül", urun="Kaşar Peyniri 1KG"), "listing-1")
    assert res == "deduped"
    fs = [c.args[0] for c in sb.table().insert.call_args_list if c.args and "fact_id" in c.args[0]]
    assert fs and fs[0]["fact_id"] == "existing-fact-11"


def test_recall_source_never_product_merges():
    # eu_safety_gate: same brand + generic product ("Passenger car") but a DIFFERENT
    # recall must NOT collapse (each alert is a distinct event). Eligibility gate off.
    sb = MagicMock()
    sb.table().select().eq().eq().execute.return_value.data = []
    existing_stmt = ("Otokurgu — Passenger car: fuel pump impeller defect. "
                     "(Kaynak: EU Safety Gate, 10.03.2026)")
    sb.table().select().eq().execute.return_value.data = [
        {"id": "existing-eu-1", "statement": existing_stmt}]
    sb.table().insert().execute.return_value.data = [{"id": "fact-eu-new"}]
    inj = Injector(supabase=sb, system_user_id=SYS, write=True)
    e = _e(source="eu_safety_gate", marka="Otokurgu", firma="Otokurgu",
           urun="Passenger car", violation="engine defect")
    assert inj.inject(e, "listing-eu") == "inserted"


def test_does_not_dedupe_taze_vs_plain_same_size():
    # TAZE (fresh) is a different product from matured -> stays separate.
    sb = MagicMock()
    sb.table().select().eq().eq().execute.return_value.data = []
    existing_stmt = ("İzgül — Kaşar Peyniri 1000G: Eritme Tuzu. "
                     "(Kaynak: T.C. Tarım ve Orman Bakanlığı, 10.03.2026)")
    sb.table().select().eq().execute.return_value.data = [
        {"id": "existing-fact-12", "statement": existing_stmt}]
    sb.table().insert().execute.return_value.data = [{"id": "fact-new2"}]
    inj = Injector(supabase=sb, system_user_id=SYS, write=True)
    res = inj.inject(_e(marka="İzgül", firma="İzgül", urun="Taze Kaşar Peyniri 1000G"), "listing-1")
    assert res == "inserted"
