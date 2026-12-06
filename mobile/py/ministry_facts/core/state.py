"""Per-source run watermark: incremental --since + GÜBİS rid resume.

A tiny JSON file (mobile/py/ministry_facts_data/watermarks.json) holding string
keys like "tarim:liste1:since" -> "2026-03-12" or "gubis:rid" -> 18342. Lets a
daily run fetch only the delta instead of re-scraping every source in full.
Corrupt/missing file is treated as empty so a bad write never blocks a run.
"""
import json
from pathlib import Path

DEFAULT_PATH = Path(__file__).resolve().parents[1] / "ministry_facts_data" / "watermarks.json"


def load(path=DEFAULT_PATH) -> dict:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError, OSError):
        return {}


def save(data: dict, path=DEFAULT_PATH) -> None:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def get(key: str, path=DEFAULT_PATH, default=None):
    return load(path).get(key, default)


def set_(key: str, value, path=DEFAULT_PATH) -> None:
    data = load(path)
    data[key] = value
    save(data, path)
