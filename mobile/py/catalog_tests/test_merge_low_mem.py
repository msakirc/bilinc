"""--low-mem merge path must be byte-identical to the reference run().

The streaming/sharded merge (run_low_mem) exists only to drop peak RAM at FSQ scale
(6.48M records OOM run() at load). Its whole safety argument is that it reuses the SAME
union-find, matchers, thresholds, merge_cluster and canonical_id_for as run() — only WHERE
the data lives changes. This test locks that: over a fixture corpus exercising every branch
(strong-key union, business fuzzy + geo-cap, product/brand/work fuzzy, dealer brand-edge,
product->brand parent, ownership edge, single-token brand hub exemption), the two paths must
produce the SAME set of lines in every catalog/<type>.jsonl. §6.2 of the low-mem handoff.
"""
import json
import importlib.util
from pathlib import Path

import catalog_common as cc

_PY_DIR = Path(__file__).resolve().parent.parent


def _load_merge():
    spec = importlib.util.spec_from_file_location("merge_catalog_mod", _PY_DIR / "merge-catalog.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _corpus():
    """Two source files exercising all dedup + link branches. Deterministic."""
    B, P, BR, W = cc.ENTITY_BUSINESS, cc.ENTITY_PRODUCT, cc.ENTITY_BRAND, cc.ENTITY_WORK

    def rec(**kw):
        return cc.make_record(**kw)

    src_a = [
        # strong-key business merge (shared gers) + a fuzzy geo neighbour in src_b
        rec(entity_type=B, source="a", source_id="a1", name="Fincanzade Kadıköy",
            keys={"gers": "G1"}, lat=40.9901, lon=29.0270,
            public={"category": "cafe"}),
        rec(entity_type=B, source="a", source_id="a2", name="Fincanzade",
            keys={"gers": "G1"}, lat=40.9901, lon=29.0270, public={"category": "cafe"}),
        # civic / generic-only business — never fuzzy-merges, dedups on key only
        rec(entity_type=B, source="a", source_id="a3", name="Sepetçi",
            keys={"osm": "O1"}, lat=41.05, lon=29.05, public={"category": "supermarket"}),
        # product with barcode + brand (links to brand "Toka")
        rec(entity_type=P, source="a", source_id="a4", name="Toka Kola 1L",
            keys={"gtin": "8690000000001"}, attrs={"brand": "Toka"}),
        # brand with owner edge (owner QID resolves to the Yeltek brand in src_b)
        rec(entity_type=BR, source="a", source_id="a5", name="Toka",
            keys={"wikidata": "Q1"},
            attrs={"owners_raw": [{"owner_wikidata": "Qv", "edge_kind": "parent",
                                   "proportion": None, "valid_from": None, "valid_to": None}]}),
        # work with a year
        rec(entity_type=W, source="a", source_id="a6", name="Bohemian Rhapsody",
            keys={"mbid": "M1"}, attrs={"year": 1975}),
    ]

    src_b = [
        # fuzzy geo neighbour of a1/a2 (no shared key) — ~15m away -> merges into the cluster
        rec(entity_type=B, source="b", source_id="b1", name="Fincanzade",
            lat=40.99012, lon=29.02702, public={"category": "cafe"}),
        # two independent "Yeltek" appliance dealers (bare-brand -> must NOT fuzzy-merge)
        rec(entity_type=B, source="b", source_id="b2", name="Yeltek",
            lat=41.10, lon=29.10, public={"category": "electronics"}),
        rec(entity_type=B, source="b", source_id="b3", name="Yeltek",
            lat=41.50, lon=29.50, public={"category": "electronics"}),
        # single-token brand target for the dealer nav-edge + hub exemption
        rec(entity_type=BR, source="b", source_id="b4", name="Yeltek", keys={"wikidata": "Qv"}),
        # product, same brand, DIFFERENT barcode -> distinct SKU (not merged), still brand-linked
        rec(entity_type=P, source="b", source_id="b5", name="Toka Kola Zero 1L",
            keys={"gtin": "8690000000002"}, attrs={"brand": "Toka"}),
        # same work name, different year -> distinct work
        rec(entity_type=W, source="b", source_id="b6", name="Bohemian Rhapsody",
            keys={"mbid": "M2"}, attrs={"year": 2018}),
    ]
    return {"a": src_a, "b": src_b}


def _read_catalog(cat_dir):
    """type -> sorted list of canonical json lines."""
    out = {}
    for path in sorted(cat_dir.glob("*.jsonl")):
        with open(path, encoding="utf-8") as f:
            out[path.stem] = sorted(line.rstrip("\n") for line in f if line.strip())
    return out


def _run(mod, raw_dir, cat_dir, monkeypatch, low_mem):
    monkeypatch.setattr(cc, "RAW_DIR", raw_dir)
    monkeypatch.setattr(mod, "CATALOG_DIR", cat_dir)
    cc.set_extra_generic(set())  # reset the global before each path
    if low_mem:
        mod.run_low_mem(report_only=False)
    else:
        mod.run(report_only=False)
    cc.set_extra_generic(set())  # restore for any later test
    return _read_catalog(cat_dir)


def test_low_mem_is_byte_identical_to_run(tmp_path, monkeypatch):
    mod = _load_merge()
    monkeypatch.setattr(mod, "_SHARD_DIR", tmp_path / "shards")

    raw = tmp_path / "raw"
    raw.mkdir()
    monkeypatch.setattr(cc, "RAW_DIR", raw)
    for source, records in _corpus().items():
        cc.write_records(source, records)

    oracle = _run(mod, raw, tmp_path / "cat_oracle", monkeypatch, low_mem=False)
    lowmem = _run(mod, raw, tmp_path / "cat_lowmem", monkeypatch, low_mem=True)

    # Same set of type files, and each file's line SET identical (order-independent, §6.2).
    assert set(oracle) == set(lowmem), f"file sets differ: {set(oracle)} vs {set(lowmem)}"
    for t in oracle:
        assert oracle[t] == lowmem[t], f"catalog/{t}.jsonl differs between run() and run_low_mem()"

    # Sanity: the fixture actually produced canonical records of every type + the links fired.
    assert set(oracle) == {"business", "product", "brand", "work"}
    biz = [json.loads(x) for x in oracle["business"]]
    prods = [json.loads(x) for x in oracle["product"]]
    # the 3 Fincanzade rows collapsed to ONE; the two Yeltek dealers stayed distinct
    assert sum(1 for b in biz if "Fincanzade" in b["name"]) == 1
    assert sum(1 for b in biz if b["name"] == "Yeltek") == 2
    # dealer nav-edge + product parent edge both stamped (proves Phase C ran)
    assert any(b.get("attrs", {}).get("brand_id") for b in biz), "dealer brand_id edge missing"
    assert all(p.get("attrs", {}).get("parent_id") for p in prods), "product parent_id edge missing"


def test_low_mem_report_mode_writes_nothing(tmp_path, monkeypatch):
    mod = _load_merge()
    monkeypatch.setattr(mod, "_SHARD_DIR", tmp_path / "shards")
    raw = tmp_path / "raw"
    raw.mkdir()
    monkeypatch.setattr(cc, "RAW_DIR", raw)
    for source, records in _corpus().items():
        cc.write_records(source, records)

    cat = tmp_path / "cat_report"
    monkeypatch.setattr(mod, "CATALOG_DIR", cat)
    cc.set_extra_generic(set())
    mod.run_low_mem(report_only=True)
    cc.set_extra_generic(set())

    # report mode writes no catalog files and leaves no shard temp files behind
    assert not cat.exists() or not any(cat.glob("*.jsonl"))
    assert not any((tmp_path / "shards").glob("shard_*.jsonl"))
