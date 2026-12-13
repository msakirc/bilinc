from ownership_overrides import overrides_from_rows


def test_maps_supabase_rows_to_edge_dicts():
    rows = [{
        "child_cid": "aaaa", "parent_cid": "bbbb", "edge_kind": "parent_org",
        "proportion": 0.5, "valid_from": "2020-01-01", "valid_to": None,
        "rank": "preferred", "active": True,
    }]
    out = overrides_from_rows(rows)
    assert out == [{
        "child_cid": "aaaa", "parent_cid": "bbbb", "edge_kind": "parent_org",
        "proportion": 0.5, "valid_from": "2020-01-01", "valid_to": None, "rank": "preferred",
    }]


def test_drops_inactive_rows():
    rows = [{"child_cid": "aaaa", "parent_cid": "bbbb", "edge_kind": "parent_org",
             "proportion": None, "valid_from": None, "valid_to": None,
             "rank": "normal", "active": False}]
    assert overrides_from_rows(rows) == []
