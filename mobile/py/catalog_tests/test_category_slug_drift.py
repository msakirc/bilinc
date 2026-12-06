"""Every business slug the category map can emit MUST exist in the seeded SQL, or the
DynamoDB GSI1 `CAT#<slug>` browse silently returns nothing (the stale-slug bug that
catalog_categories was built to fix). Parses BOTH seed files (the Diğer buckets live
only in add_catalog_categories.sql)."""
import re
from pathlib import Path

import catalog_categories as cat

DB = Path(__file__).parent.parent.parent / "db"
# matches the slug as the first quoted token right after '(' in an INSERT VALUES row;
# does NOT match `WHERE slug = '...'` (no '(' immediately before the quote).
_SLUG = re.compile(r"\(\s*'([a-z][a-z0-9-]*)'\s*,")


def _seeded_slugs() -> set:
    slugs: set = set()
    for fname in ("categories_seed.sql", "add_catalog_categories.sql"):
        text = (DB / fname).read_text(encoding="utf-8")
        slugs |= set(_SLUG.findall(text))
    return slugs


def test_all_valid_business_slugs_are_seeded():
    seeded = _seeded_slugs()
    missing = cat.VALID_BUSINESS_SLUGS - seeded
    assert not missing, f"slugs in VALID_BUSINESS_SLUGS but not seeded in SQL: {sorted(missing)}"
