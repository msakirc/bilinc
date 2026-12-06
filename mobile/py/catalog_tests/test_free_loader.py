"""Guardrail tests for free_loader.py -- the truly-free resumable DynamoDB loader.

Uses an in-memory fake DynamoDB client that can simulate every failure mode the free-tier
load will actually hit: whole-request throttling, partial UnprocessedItems, poison
(ValidationException) items, oversize items, and mid-run interruption. No AWS, no sleeps.
"""
import json
import pytest

import free_loader as FL


# --------------------------------------------------------------------------- #
# Fakes
# --------------------------------------------------------------------------- #
class FakeClientError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.response = {"Error": {"Code": code}}


class PassThroughSerializer:
    """Identity serializer -> typed item == native item (PK stays a plain str)."""
    def serialize(self, v):
        return v


class FakeDynamo:
    def __init__(self):
        self.store = {}
        self.batch_calls = 0
        self.put_calls = 0
        self.throttle_batches = 0      # raise ThrottlingException on the next N batch calls
        self.unprocessed_leave = 0     # leave N items unprocessed on the NEXT batch call
        self.poison_pks = set()        # PKs that raise ValidationException (batch + put)
        self.server_error_batches = 0  # raise InternalServerError on next N batch calls
        self.pre_batch = None          # optional callback() before each batch call

    def batch_write_item(self, RequestItems):
        self.batch_calls += 1
        if self.pre_batch:
            self.pre_batch()
        if self.throttle_batches > 0:
            self.throttle_batches -= 1
            raise FakeClientError("ThrottlingException")
        if self.server_error_batches > 0:
            self.server_error_batches -= 1
            raise FakeClientError("InternalServerError")
        table, reqs = next(iter(RequestItems.items()))
        pks = [r["PutRequest"]["Item"]["PK"] for r in reqs]
        if any(pk in self.poison_pks for pk in pks):
            raise FakeClientError("ValidationException")
        unprocessed, to_write = [], reqs
        if self.unprocessed_leave > 0:
            keep = min(self.unprocessed_leave, len(reqs))
            unprocessed, to_write = reqs[:keep], reqs[keep:]
            self.unprocessed_leave = 0
        for r in to_write:
            it = r["PutRequest"]["Item"]
            self.store[it["PK"]] = it
        return {"UnprocessedItems": {table: unprocessed} if unprocessed else {}}

    def put_item(self, TableName, Item):
        self.put_calls += 1
        if Item["PK"] in self.poison_pks:
            raise FakeClientError("ValidationException")
        self.store[Item["PK"]] = Item
        return {}


def make_items(n, prefix="L#b"):
    return [(i, {"PK": f"{prefix}{i}", "SK": "META", "name": f"n{i}", "rating": 4.5})
            for i in range(n)]


@pytest.fixture(autouse=True)
def _no_sleep(monkeypatch):
    monkeypatch.setattr(FL.time, "sleep", lambda *_a, **_k: None)


def build_loader(fake, tmp_path, total=0, **kw):
    cp = FL.Checkpoint(table="t", total=total)
    return FL.BatchLoader(fake, "t", PassThroughSerializer(), cp,
                          checkpoint_path=tmp_path / "ckpt.json",
                          dlq_path=tmp_path / "dlq.jsonl", **kw)


# --------------------------------------------------------------------------- #
# Pure helpers
# --------------------------------------------------------------------------- #
def test_to_dynamo_floats_to_decimal():
    from decimal import Decimal
    out = FL.to_dynamo({"a": 1.5, "b": [2.0, {"c": 3.25}], "d": "x", "e": 7})
    assert out["a"] == Decimal("1.5")
    assert out["b"][1]["c"] == Decimal("3.25")
    assert out["d"] == "x" and out["e"] == 7


def test_backoff_bounds():
    for attempt in range(0, 12):
        s = FL.backoff_seconds(attempt)
        ceiling = min(FL.BACKOFF_CAP, FL.BACKOFF_BASE * (2 ** attempt))
        assert 0.0 <= s <= ceiling


def test_item_too_big():
    small = {"PK": "L#x", "blob": "a" * 100}
    big = {"PK": "L#y", "blob": "a" * (FL.MAX_ITEM_BYTES + 10)}
    assert not FL.item_too_big(small)
    assert FL.item_too_big(big)


def test_error_code_extraction():
    assert FL._error_code(FakeClientError("ThrottlingException")) == "ThrottlingException"


# --------------------------------------------------------------------------- #
# Happy path
# --------------------------------------------------------------------------- #
def test_happy_path_all_written(tmp_path):
    fake = FakeDynamo()
    ld = build_loader(fake, tmp_path, total=60)
    ok = ld.run(iter(make_items(60)))
    assert ok is True
    assert ld.cp.committed == 60
    assert ld.cp.written == 60
    assert ld.cp.dlq == 0
    assert len(fake.store) == 60


# --------------------------------------------------------------------------- #
# Throttle: partial UnprocessedItems must be retried, never dropped
# --------------------------------------------------------------------------- #
def test_partial_unprocessed_retried(tmp_path):
    fake = FakeDynamo()
    fake.unprocessed_leave = 10          # first batch leaves 10 items unprocessed
    ld = build_loader(fake, tmp_path, total=25)
    ok = ld.run(iter(make_items(25)))
    assert ok is True
    assert len(fake.store) == 25         # all 25 eventually land
    assert ld.cp.written == 25
    assert ld.cp.unprocessed_retries >= 1
    assert fake.batch_calls >= 2         # retried the unprocessed remainder


def test_whole_request_throttle_retried(tmp_path):
    fake = FakeDynamo()
    fake.throttle_batches = 4            # first 4 batch calls throttle outright
    ld = build_loader(fake, tmp_path, total=25)
    ok = ld.run(iter(make_items(25)))
    assert ok is True
    assert len(fake.store) == 25
    assert ld.cp.throttle_events >= 4
    assert fake.batch_calls >= 5


def test_transient_server_error_retried(tmp_path):
    fake = FakeDynamo()
    fake.server_error_batches = 3
    ld = build_loader(fake, tmp_path, total=25)
    ok = ld.run(iter(make_items(25)))
    assert ok is True
    assert len(fake.store) == 25


# --------------------------------------------------------------------------- #
# Poison: ValidationException isolates the bad item, keeps the rest
# --------------------------------------------------------------------------- #
def test_poison_item_isolated_to_dlq(tmp_path):
    fake = FakeDynamo()
    fake.poison_pks = {"L#b5"}           # one bad item in the first 25-batch
    ld = build_loader(fake, tmp_path, total=25)
    ok = ld.run(iter(make_items(25)))
    assert ok is True
    assert ld.cp.dlq == 1
    assert "L#b5" not in fake.store      # poison never written
    assert len(fake.store) == 24         # the other 24 landed via per-item isolation
    assert ld.cp.committed == 25         # committed still advances (poison is 'handled')
    dlq_lines = [json.loads(l) for l in open(tmp_path / "dlq.jsonl", encoding="utf-8")]
    assert len(dlq_lines) == 1
    assert dlq_lines[0]["item"]["PK"] == "L#b5"


def test_oversize_item_dead_lettered_upfront(tmp_path):
    fake = FakeDynamo()
    ld = build_loader(fake, tmp_path, total=2)
    big = {"PK": "L#big", "SK": "META", "blob": "a" * (FL.MAX_ITEM_BYTES + 5)}
    ok = ld.run(iter([(0, {"PK": "L#ok", "SK": "META"}), (1, big)]))
    assert ok is True
    assert ld.cp.dlq == 1
    assert "L#big" not in fake.store
    assert "L#ok" in fake.store


# --------------------------------------------------------------------------- #
# Interruption: graceful stop is resumable and never over-commits
# --------------------------------------------------------------------------- #
def test_stop_at_batch_boundary_not_overcommitted(tmp_path):
    fake = FakeDynamo()
    ld = build_loader(fake, tmp_path, total=50)
    src = make_items(50)

    def stream():
        for i, pair in enumerate(src):
            if i == 25:
                ld.request_stop()
            yield pair

    ok = ld.run(stream())
    assert ok is False
    assert ld.cp.committed == 25         # exactly the first batch
    assert len(fake.store) == 25


def test_stop_mid_batch_does_not_advance_committed(tmp_path):
    fake = FakeDynamo()
    ld = build_loader(fake, tmp_path, total=25)
    # Stop is tripped the instant the first batch call happens, before it can drain.
    fake.throttle_batches = 99
    fake.pre_batch = lambda: ld.request_stop()
    ok = ld.run(iter(make_items(25)))
    assert ok is False
    assert ld.cp.committed == 0          # undone batch must NOT count as committed
    assert len(fake.store) == 0


def test_checkpoint_persisted_on_stop(tmp_path):
    fake = FakeDynamo()
    ld = build_loader(fake, tmp_path, total=50)
    src = make_items(50)

    def stream():
        for i, pair in enumerate(src):
            if i == 25:
                ld.request_stop()
            yield pair

    ld.run(stream())
    saved = FL.Checkpoint.load(tmp_path / "ckpt.json")
    assert saved is not None
    assert saved.committed == 25


# --------------------------------------------------------------------------- #
# Resume: committed offset skips already-loaded records (idempotent boundary)
# --------------------------------------------------------------------------- #
def test_resume_skips_committed(tmp_path):
    fake = FakeDynamo()
    # First run: load 25, then stop.
    ld1 = build_loader(fake, tmp_path, total=50)
    src = make_items(50)

    def stream():
        for i, pair in enumerate(src):
            if i == 25:
                ld1.request_stop()
            yield pair

    ld1.run(stream())
    assert ld1.cp.committed == 25

    # Second run resumes from committed=25, loads the rest.
    cp2 = FL.Checkpoint.load(tmp_path / "ckpt.json")
    ld2 = FL.BatchLoader(fake, "t", PassThroughSerializer(), cp2,
                         checkpoint_path=tmp_path / "ckpt.json",
                         dlq_path=tmp_path / "dlq.jsonl")
    ok = ld2.run(iter(src[cp2.committed:]))
    assert ok is True
    assert cp2.committed == 50
    assert len(fake.store) == 50


def test_checkpoint_atomic_roundtrip(tmp_path):
    cp = FL.Checkpoint(table="t", committed=123, written=120, dlq=3, total=1000)
    cp.save(tmp_path / "ckpt.json")
    loaded = FL.Checkpoint.load(tmp_path / "ckpt.json")
    assert loaded.committed == 123
    assert loaded.written == 120
    assert loaded.dlq == 3
    assert loaded.table == "t"


# --------------------------------------------------------------------------- #
# DLQ retry recovers items that are no longer poison
# --------------------------------------------------------------------------- #
def test_retry_dlq_recovers(tmp_path, monkeypatch):
    fake = FakeDynamo()
    dlq = tmp_path / "dlq.jsonl"
    with open(dlq, "w", encoding="utf-8") as f:
        f.write(json.dumps({"reason": "was poison",
                            "item": {"PK": "L#recover", "SK": "META"}}) + "\n")
    monkeypatch.setattr(FL, "DLQ_PATH", dlq)
    ld = build_loader(fake, tmp_path, total=0)
    FL.cmd_retry_dlq(ld)
    assert "L#recover" in fake.store
    remaining = [l for l in open(dlq, encoding="utf-8") if l.strip()]
    assert remaining == []


def test_retry_dlq_keeps_still_failing(tmp_path, monkeypatch):
    fake = FakeDynamo()
    fake.poison_pks = {"L#stillbad"}
    dlq = tmp_path / "dlq.jsonl"
    with open(dlq, "w", encoding="utf-8") as f:
        f.write(json.dumps({"reason": "poison", "item": {"PK": "L#stillbad", "SK": "META"}}) + "\n")
    monkeypatch.setattr(FL, "DLQ_PATH", dlq)
    ld = build_loader(fake, tmp_path, total=0)
    FL.cmd_retry_dlq(ld)
    remaining = [json.loads(l) for l in open(dlq, encoding="utf-8") if l.strip()]
    assert len(remaining) == 1
    assert remaining[0]["item"]["PK"] == "L#stillbad"


# --------------------------------------------------------------------------- #
# iter_serving resume skip (file/line walk) -- monkeypatch serving_item to identity
# --------------------------------------------------------------------------- #
def test_iter_serving_resume_offset(tmp_path, monkeypatch):
    cat = tmp_path / "catalog"
    cat.mkdir()
    # two files, alphabetical order: a.jsonl then b.jsonl
    (cat / "a.jsonl").write_text(
        "\n".join(json.dumps({"id": i}) for i in range(3)) + "\n", encoding="utf-8")
    (cat / "b.jsonl").write_text(
        "\n".join(json.dumps({"id": i}) for i in range(3, 6)) + "\n", encoding="utf-8")
    monkeypatch.setattr(FL, "serving_item", lambda r: r)
    got = list(FL.iter_serving(after=4, catalog_dir=cat))
    assert [idx for idx, _ in got] == [4, 5]
    assert [item["id"] for _, item in got] == [4, 5]


def test_count_records(tmp_path, monkeypatch):
    cat = tmp_path / "catalog"
    cat.mkdir()
    (cat / "a.jsonl").write_text("{}\n{}\n\n{}\n", encoding="utf-8")   # blank line ignored
    assert FL.count_records(cat) == 3


# --------------------------------------------------------------------------- #
# Yaşar Usta heartbeat (--heartbeat-file) — additive, opt-in
# --------------------------------------------------------------------------- #
def test_beat_writes_parseable_float(tmp_path):
    hb = tmp_path / "yasar.heartbeat"
    loader = build_loader(FakeDynamo(), tmp_path, heartbeat_path=hb)
    loader._beat()
    assert hb.exists()
    float(hb.read_text().strip())  # bare float — the hub reads it via float(f.read())


def test_beat_noop_without_path(tmp_path):
    loader = build_loader(FakeDynamo(), tmp_path)  # no heartbeat_path -> None
    assert loader._heartbeat_path is None
    loader._beat()                                  # must not raise
    assert not (tmp_path / "yasar.heartbeat").exists()


def test_beat_swallows_write_error(tmp_path, monkeypatch):
    hb = tmp_path / "yasar.heartbeat"
    loader = build_loader(FakeDynamo(), tmp_path, heartbeat_path=hb)
    monkeypatch.setattr(FL.time, "time",
                        lambda: (_ for _ in ()).throw(RuntimeError("boom")))
    loader._beat()  # broad except -> no exception propagates


def test_beat_fires_during_throttle_drain(tmp_path, monkeypatch):
    fake = FakeDynamo()
    fake.throttle_batches = 3  # 3 throttles, then the 4th batch call succeeds
    loader = build_loader(fake, tmp_path, heartbeat_path=tmp_path / "yasar.heartbeat")
    calls = []
    monkeypatch.setattr(loader, "_beat", lambda: calls.append(1))
    loader._flush([{"PK": "L#b0", "SK": "META", "name": "n0"}])
    assert fake.store                     # item eventually landed
    assert len(calls) >= 3                # _beat runs on each drain-loop iteration
