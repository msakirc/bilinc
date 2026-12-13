"""Per-source run watermark (incremental --since + GÜBİS rid resume)."""
from ministry_facts.core import state


def test_load_missing_file_returns_empty(tmp_path):
    assert state.load(tmp_path / "nope.json") == {}


def test_save_then_load_roundtrip(tmp_path):
    p = tmp_path / "wm.json"
    state.save({"tarim:liste1:since": "2026-03-12"}, p)
    assert state.load(p)["tarim:liste1:since"] == "2026-03-12"


def test_get_returns_default_when_absent(tmp_path):
    p = tmp_path / "wm.json"
    assert state.get("gubis:rid", path=p, default=0) == 0


def test_set_merges_without_dropping_other_keys(tmp_path):
    p = tmp_path / "wm.json"
    state.set_("a:since", "2026-01-01", path=p)
    state.set_("gubis:rid", 1234, path=p)
    data = state.load(p)
    assert data["a:since"] == "2026-01-01"
    assert data["gubis:rid"] == 1234


def test_corrupt_file_is_treated_as_empty(tmp_path):
    p = tmp_path / "wm.json"
    p.write_text("{ not json", encoding="utf-8")
    assert state.load(p) == {}
