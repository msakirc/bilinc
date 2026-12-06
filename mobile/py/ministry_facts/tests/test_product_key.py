from ministry_facts.core.product_key import (
    product_tokens, norm_violations, identity_tokens_from_statement,
    product_tokens_from_raw, dedup_eligible,
)


def test_dedup_eligibility_by_source_family():
    assert dedup_eligible("tarim:liste1") and dedup_eligible("titck:113")
    # recall sources never product-merge (distinct alerts, generic product names)
    assert not dedup_eligible("eu_safety_gate")
    assert not dedup_eligible("gubis")
    assert not dedup_eligible(None)


# ── product_tokens: grammage folding ──────────────────────────────────────
def test_grammage_variants_fold_to_same_key():
    # the exact bug the user reported: 1000G vs 1KG are the same product
    a = product_tokens("İZGÜL ÇİFTLİĞİ", "KAŞAR PEYNİRİ 1000G")
    b = product_tokens("İZGÜL ÇİFTLİĞİ", "KAŞAR PEYNİRİ 1KG")
    assert a == b
    assert a == frozenset({"izgul", "ciftligi", "kasar", "peyniri"})


def test_no_grammage_tokens_survive():
    toks = product_tokens(None, "KAŞAR PEYNİRİ 2000G")
    assert "2000g" not in toks and "2000" not in toks
    assert toks == frozenset({"kasar", "peyniri"})


def test_full_unit_words_fold_like_abbreviations():
    # "5 LİTRE" / "1 LT" / "1000 ML" are all the same product volume-wise
    a = product_tokens(None, "NATÜREL SIZMA ZEYTİNYAĞI 5 LİTRE")
    b = product_tokens(None, "NATUREL SIZMA ZEYTİNYAĞI 1 LT")
    c = product_tokens(None, "NATUREL SIZMA ZEYTİNYAĞI (1000 ML)")
    assert a == b == c == frozenset({"naturel", "sizma", "zeytinyagi"})


# ── product_tokens: modifiers stay distinct ───────────────────────────────
def test_descriptive_modifier_taze_stays_separate():
    plain = product_tokens("X", "KAŞAR PEYNİRİ 1000G")
    taze = product_tokens("X", "TAZE KAŞAR PEYNİRİ 1000G")
    assert plain != taze
    assert "taze" in taze


# ── product_tokens: bare numbers are IDENTITY (cosmetics shades), not size ─
def test_cosmetic_shade_numbers_stay_distinct():
    # lipstick shades No:24 vs No:25 are different products — must NOT merge
    assert product_tokens("Turuncu", "RujiX Parlak No:24") != \
           product_tokens("Turuncu", "RujiX Parlak No:25")
    # series numbers on a base coat likewise stay distinct
    assert product_tokens(None, "Ojecim Color Rubber Base Coat 07") != \
           product_tokens(None, "Ojecim Color Rubber Base Coat 08")


def test_true_size_variants_still_merge():
    # same product, different container SIZE (unit present) -> one product
    a = product_tokens("Temizsu", "Köpük Hand Turkuaz 30 kg")
    b = product_tokens("Temizsu", "Köpük Hand Turkuaz 5 kg")
    assert a == b and "kg" not in a and "30" not in a


# ── product_tokens: word order + brand-field agnostic ─────────────────────
def test_word_order_independent():
    assert product_tokens(None, "DANA KIYMA (ÇİĞ)") == product_tokens(None, "ÇİĞ DANA KIYMA")


def test_brand_field_rearrangement_yields_same_key():
    # ministry moves the brand between Marka and UrunAdi across runs/lists
    a = product_tokens("İZGÜL ÇİFTLİĞİ", "KAŞAR PEYNİR 1000GR")
    b = product_tokens(None, "İZGÜL ÇİFTLİĞİ KAŞAR PEYNİR 1000GR")
    assert a == b


# ── product_tokens: generic / company-form / empty guards ─────────────────
def test_generic_and_company_form_tokens_dropped():
    toks = product_tokens("GÜNSAY SÜT ÜRÜNLERİ GIDA SANAYİ TİCARET LTD. ŞTİ.",
                          "İZGÜL ÇİFTLİĞİ KAŞAR PEYNİRİ 1000G")
    assert {"izgul", "ciftligi", "kasar", "peyniri"} <= toks
    for g in ("gida", "sanayi", "ticaret", "urunleri", "ltd", "sti"):
        assert g not in toks


def test_empty_inputs_give_empty_key():
    assert product_tokens(None, None) == frozenset()
    assert product_tokens("", "") == frozenset()
    assert product_tokens("-", "") == frozenset()   # literal dash Marka
    assert product_tokens(None, "1000 G") == frozenset()  # only grammage → empty


# ── identity_tokens_from_statement: round-trips product_tokens ────────────
def test_statement_identity_matches_entry_key():
    stmt = ("GÜNSAY SÜT ÜRÜNLERİ GIDA SANAYİ TİCARET LTD. ŞTİ. — "
            "İZGÜL ÇİFTLİĞİ KAŞAR PEYNİRİ 1000G: % Yağ Oranının Düşük Olması, "
            "Eritme Tuzu Tespiti. (Kaynak: T.C. Tarım ve Orman Bakanlığı, 30.07.2026)")
    assert identity_tokens_from_statement(stmt) == product_tokens(
        "GÜNSAY SÜT ÜRÜNLERİ GIDA SANAYİ TİCARET LTD. ŞTİ.",
        "İZGÜL ÇİFTLİĞİ KAŞAR PEYNİRİ 1KG")   # 1000G statement == 1KG entry


def test_statement_identity_distinguishes_taze():
    plain = ("Acme — Kaşar Peyniri 1000G: X. (Kaynak: T.C. Tarım ve Orman Bakanlığı, 1.1.2026)")
    taze = ("Acme — Taze Kaşar Peyniri 2000G: X. (Kaynak: T.C. Tarım ve Orman Bakanlığı, 1.1.2026)")
    assert identity_tokens_from_statement(plain) != identity_tokens_from_statement(taze)


# ── product_tokens_from_raw: source-aware, preserves in-name colon ────────
def test_raw_titck_preserves_shade_colon():
    # titck product lives in "Ürün"; the shade number after the colon is identity,
    # so different shades yield different keys (must NOT collapse into one fact)
    a = product_tokens_from_raw("titck:113", {"Ürün": "RujiX Parlak No:24"})
    b = product_tokens_from_raw("titck:113", {"Ürün": "RujiX Parlak No:25"})
    assert a != b
    assert "no24" in a and "no25" in b


def test_raw_tarim_uses_marka_and_urunadi():
    toks = product_tokens_from_raw("tarim:liste1",
                                   {"Marka": "İZGÜL ÇİFTLİĞİ", "UrunAdi": "KAŞAR PEYNİRİ 1000G"})
    assert toks == frozenset({"izgul", "ciftligi", "kasar", "peyniri"})


def test_raw_gubis_uses_lowercase_keys():
    toks = product_tokens_from_raw("gubis", {"marka": "Alevli", "urun": "Set Üstü Ocak"})
    assert {"alevli", "ocak"} <= toks


# ── norm_violations: kill the ",, ," artifact ─────────────────────────────
def test_norm_violations_collapses_br_artifact():
    raw = "% Yağ Oranının Düşük Olması,</br></br>Eritme Tuzu Tespiti"
    assert norm_violations(raw) == "% Yağ Oranının Düşük Olması, Eritme Tuzu Tespiti"


def test_norm_violations_dedups_and_strips_tags():
    raw = "Eritme Tuzu Tespiti,</br>Eritme Tuzu Tespiti<br/>"
    assert norm_violations(raw) == "Eritme Tuzu Tespiti"


def test_norm_violations_empty():
    assert norm_violations("") == ""
    assert norm_violations(None) == ""
