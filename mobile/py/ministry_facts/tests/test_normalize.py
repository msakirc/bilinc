from ministry_facts.core.models import normalize_name

def test_strips_suffixes_and_folds_diacritics():
    assert normalize_name("Ülfet Çikolata San. ve Tic. A.Ş.") == normalize_name("ülfet çikolata")
    assert normalize_name("ÜLFET") == normalize_name("ülfet") == "ulfet"

def test_empty():
    assert normalize_name("") == ""
    assert normalize_name(None) == ""
