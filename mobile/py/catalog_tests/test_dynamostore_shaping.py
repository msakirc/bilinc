"""Request-shaping + key-schema tests for DynamoStore without AWS.

Uses a hand-rolled in-memory FakeTable (no moto) that enforces the LIVE table's
COMPOSITE key schema: PK (HASH) + SK (RANGE). Any get/put/update/batch that omits
PK or SK raises _ValidationException — exactly the failure the real table throws and
that FakeStore (used by every other test) silently tolerated, hiding the original
single-`pk` bug. So this file is the regression guard: it fails against the old code.

A real DynamoDB-Local end-to-end test can be layered on later; this dependency-free
twin already pins the schema contract DynamoStore must satisfy.
"""
import pytest

from catalog_store import DynamoStore, _pk_entity, FP_SHARDS


class _ConditionalCheckFailedException(Exception):
    pass


class _ValidationException(Exception):
    """Stand-in for botocore ValidationException (key element schema mismatch)."""


def _require_pk_sk(d, what):
    if "PK" not in d or "SK" not in d:
        raise _ValidationException(
            f"{what}: provided key elements do not match the schema "
            f"(need PK+SK, got {sorted(d)})")


def _ckey(d):
    return (d["PK"], d["SK"])


class _FakeExceptions:
    ConditionalCheckFailedException = _ConditionalCheckFailedException


class _FakeClient:
    def __init__(self, table):
        self._table = table
        self.exceptions = _FakeExceptions()

    def batch_get_item(self, RequestItems):
        out = {}
        for tname, spec in RequestItems.items():
            hits = []
            for key in spec["Keys"]:
                _require_pk_sk(key, "BatchGetItem key")
                item = self._table._items.get(_ckey(key))
                if item is not None:
                    hits.append(dict(item))
            out[tname] = hits
        return {"Responses": out}


class _FakeMeta:
    def __init__(self, table):
        self.client = _FakeClient(table)


class FakeTable:
    """Minimal in-memory twin of a boto3 dynamodb Table with composite PK+SK."""

    def __init__(self, name="bilinc-catalog-test"):
        self.name = name
        self._items = {}  # (PK, SK) -> item dict
        self.meta = _FakeMeta(self)

    def put_item(self, Item, ConditionExpression=None, ExpressionAttributeValues=None):
        _require_pk_sk(Item, "PutItem")
        key = _ckey(Item)
        cur = self._items.get(key)
        if ConditionExpression == "attribute_not_exists(PK)":
            if cur is not None:
                raise _ConditionalCheckFailedException()
        elif ConditionExpression == "canonical_id = :loser":
            loser = ExpressionAttributeValues[":loser"]
            if cur is None or cur.get("canonical_id") != loser:
                raise _ConditionalCheckFailedException()
        elif ConditionExpression == "attribute_not_exists(merged_into)":
            if cur is not None and "merged_into" in cur:
                raise _ConditionalCheckFailedException()
        elif ConditionExpression is not None:
            raise AssertionError(f"unexpected ConditionExpression: {ConditionExpression}")
        self._items[key] = dict(Item)

    def get_item(self, Key):
        _require_pk_sk(Key, "GetItem")
        item = self._items.get(_ckey(Key))
        return {"Item": dict(item)} if item is not None else {}

    def update_item(self, Key, UpdateExpression, ExpressionAttributeValues):
        _require_pk_sk(Key, "UpdateItem")
        item = self._items.setdefault(_ckey(Key), {"PK": Key["PK"], "SK": Key["SK"]})
        set_part, _, remove_part = UpdateExpression.strip().partition("REMOVE")
        set_part = set_part.replace("SET", "", 1).strip()
        if set_part:
            for assign in set_part.split(","):
                field, _, val_ref = assign.partition("=")
                item[field.strip()] = ExpressionAttributeValues[val_ref.strip()]
        for field in remove_part.split(","):
            field = field.strip()
            if field:
                item.pop(field, None)

    def query(self, IndexName, KeyConditionExpression, ExclusiveStartKey=None):
        # KeyConditionExpression is boto3 Key("fp").eq("FP#<n>"); pull the literal out
        # and serve only that shard's items (single page — data here is tiny).
        want = KeyConditionExpression.get_expression()["values"][1]
        items = [dict(v) for v in self._items.values() if v.get("fp") == want]
        return {"Items": items}


def _store():
    return DynamoStore(table=FakeTable())


def _record_entity(name, fuzzy_pending=False, keys=None, sources=None):
    return {
        "entity_type": "product",
        "name": name,
        "keys": keys or {},
        "sources": sources or {},
        "fuzzy_pending": fuzzy_pending,
        "mint_ts": 1.0,
    }


# --- the schema contract (the bug this whole file exists to catch) ---

def test_fake_table_rejects_single_attr_key():
    """Sanity: the twin enforces PK+SK, so the old single-`pk` code would blow up here."""
    t = FakeTable()
    with pytest.raises(_ValidationException):
        t.put_item(Item={"pk": "ENTITY#x", "canonical_id": "c"})
    with pytest.raises(_ValidationException):
        t.get_item(Key={"pk": "ENTITY#x"})


def test_store_supplies_pk_and_sk_on_every_write():
    table = FakeTable()
    s = DynamoStore(table=table)
    s.put_key("product", "gtin", "111", "cid-a")
    s.put_entity("cid-a", _record_entity("Foo"))
    for (pk, sk), item in table._items.items():
        assert item["PK"] == pk and item["SK"] == sk == "META"


# --- behaviour ---

def test_put_key_conditional_first_true_then_false():
    s = _store()
    assert s.put_key("product", "gtin", "111", "cid-a") is True
    assert s.put_key("product", "gtin", "111", "cid-b") is False  # duplicate -> conditional fail


def test_get_keys_batches_over_100_and_returns_all():
    s = _store()
    triples = []
    for i in range(150):
        et, kn, val = "product", "gtin", f"v{i}"
        s.put_key(et, kn, val, f"cid-{i}")
        triples.append((et, kn, val))
    got = s.get_keys(triples)
    assert len(got) == 150
    for i in range(150):
        assert got[("product", "gtin", f"v{i}")] == f"cid-{i}"


def test_put_entity_true_writes_sharded_fp_marker():
    table = FakeTable()
    s = DynamoStore(table=table)
    s.put_entity("c1", _record_entity("Foo", fuzzy_pending=True))
    item = table._items[(_pk_entity("c1"), "META")]
    assert item["fp"].startswith("FP#")
    assert item["fuzzy_pending"] is True
    assert "fp" not in s.get_entity("c1")  # get_entity never surfaces fp plumbing


def test_put_entity_false_has_no_fp_marker():
    table = FakeTable()
    s = DynamoStore(table=table)
    s.put_entity("c1", _record_entity("Foo", fuzzy_pending=False))
    item = table._items[(_pk_entity("c1"), "META")]
    assert "fp" not in item
    assert item["fuzzy_pending"] is False
    assert "fp" not in s.get_entity("c1")


def test_clear_fuzzy_pending_removes_fp_and_sets_false():
    table = FakeTable()
    s = DynamoStore(table=table)
    s.put_entity("c1", _record_entity("Foo", fuzzy_pending=True))
    s.clear_fuzzy_pending("c1")
    item = table._items[(_pk_entity("c1"), "META")]
    assert "fp" not in item
    assert item["fuzzy_pending"] is False


def test_iter_fuzzy_pending_is_sparse_and_sharded():
    s = _store()
    # enough entities that they land on multiple fp shards; all must be yielded once
    pending = {f"p{i}" for i in range(FP_SHARDS * 3)}
    for cid in pending:
        s.put_entity(cid, _record_entity("P", fuzzy_pending=True))
    s.put_entity("settled", _record_entity("S", fuzzy_pending=False))
    yielded = [cid for cid, _ in s.iter_fuzzy_pending()]
    assert sorted(yielded) == sorted(pending)  # all present, no dupes across shards
    # after clearing one, it drops out
    s.clear_fuzzy_pending("p0")
    assert "p0" not in {cid for cid, _ in s.iter_fuzzy_pending()}


def test_merge_repoints_tombstones_and_carries_pending():
    s = _store()
    s.put_key("product", "gtin", "S1", "surv")
    s.put_entity("surv", _record_entity("Survivor", keys={"gtin": "S1"},
                                        sources={"a#1": {"source": "a", "source_id": "1"}}))
    s.put_key("product", "gtin", "L1", "lose")
    s.put_entity("lose", _record_entity("Loser", fuzzy_pending=True, keys={"gtin": "L1"},
                                        sources={"b#2": {"source": "b", "source_id": "2"}}))

    s.merge("surv", "lose")

    assert s.get_keys([("product", "gtin", "L1")]) == {("product", "gtin", "L1"): "surv"}
    assert s.get_entity("lose").get("merged_into") == "surv"
    assert s.resolve_alias("lose") == "surv"
    surv = s.get_entity("surv")
    assert surv["fuzzy_pending"] is True
    assert "b#2" in surv["sources"]

    # second merge of the same pair = idempotent no-op
    s.merge("surv", "lose")
    assert s.resolve_alias("lose") == "surv"
    assert s.get_keys([("product", "gtin", "L1")]) == {("product", "gtin", "L1"): "surv"}
