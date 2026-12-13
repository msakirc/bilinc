from ministry_facts.core.stores import _parse_pipeline_rows, _clean_fts_query, _typed_arg

def test_clean_fts_strips_operators():
    assert _clean_fts_query('Acme*  "Gıda" (Ltd)') == "Acme Gıda Ltd"

def test_typed_arg_tags_each_value_for_libsql():
    # libSQL /v2/pipeline rejects raw args with 400 "expected internally tagged
    # enum Value" -- every arg must be a {type, value} cell.
    assert _typed_arg("Ülfet") == {"type": "text", "value": "Ülfet"}
    assert _typed_arg(20) == {"type": "integer", "value": "20"}   # int value is a string
    assert _typed_arg(1.5) == {"type": "float", "value": 1.5}
    assert _typed_arg(None) == {"type": "null"}
    assert _typed_arg(True) == {"type": "integer", "value": "1"}  # bool before int

def test_parse_pipeline_rows():
    result = {"results": [{"type": "ok", "response": {"type": "execute", "result": {
        "cols": [{"name": "id"}, {"name": "name"}, {"name": "entity_type"}],
        "rows": [
            [{"type": "text", "value": "L1"}, {"type": "text", "value": "Ülfet"}, {"type": "text", "value": "brand"}],
            [{"type": "text", "value": "L2"}, {"type": "text", "value": "Ülfet"}, {"type": "null"}],
        ]}}}]}
    rows = _parse_pipeline_rows(result)
    assert rows == [
        {"id": "L1", "name": "Ülfet", "entity_type": "brand"},
        {"id": "L2", "name": "Ülfet", "entity_type": None},
    ]

def test_parse_empty():
    assert _parse_pipeline_rows({"results": []}) == []
