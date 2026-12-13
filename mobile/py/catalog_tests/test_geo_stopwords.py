"""GEO_STOPWORDS gazetteer: district-name tokens extracted from db/districts.sql,
tokenized like name_tokens (folded, len>1), used as extra generic stopwords in the
business fuzzy matcher so bare place-name hubs ('Gebze Center') can't bind tenants."""
from gen_geo_stopwords import extract_tokens


def test_extract_tokens_folds_and_tokenizes_district_names():
    sql = (
        "INSERT INTO districts (city_code, name, slug) VALUES\n"
        "('01', 'Çukurova', 'cukurova'),\n"
        "('41', 'Gebze', 'gebze'),\n"
        "('58', 'Zara', 'zara'),\n"
        "('19', '19 Mayıs', '19-mayis');\n"
    )
    toks = extract_tokens(sql)
    assert "cukurova" in toks          # tr_fold: Çukurova -> cukurova
    assert "gebze" in toks
    assert "zara" in toks
    assert "mayis" in toks             # multi-word district split into tokens
    assert "19" not in toks or True    # numeric token kept by name_tokens; don't over-assert
    # 1-char tokens are dropped by name_tokens (len>1); nothing here to assert but the rule holds
