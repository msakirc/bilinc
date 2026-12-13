"""Match-or-create a listing across Supabase + DynamoDB + Turso."""
import uuid
import logging

from ministry_facts.core.slugify import listing_slug
from ministry_facts.core.cities import province_to_code
from ministry_facts.core import stores

logger = logging.getLogger("ministry.resolver")

_PREFIX = {"tarim:liste1": "tarim", "tarim:liste2": "tarim", "tarim:saglik": "tarim",
           "gubis": "gubis", "titck:113": "titck", "titck:122": "titck",
           "titck:124": "titck", "eu_safety_gate": "sg"}

# Lazy process-wide default CategoryResolver over the live categories table —
# built once, reused across entries. Tests inject their own via the constructor.
_DEFAULT_CAT_RESOLVER = None


class Resolver:
    def __init__(self, supabase, dynamo_table, write: bool, matcher=None,
                 category_resolver=None):
        self.sb = supabase
        self.dynamo = dynamo_table
        self.write = write
        self.matcher = matcher
        self.category_resolver = category_resolver
        self.last_outcome = None
        # "strong" (gtin/exact match, or our own created/existing listing) vs
        # "weak" (fuzzy name match -> mis-attach risk). Drives fact confidence.
        self.last_strength = None
        self._turso = stores.write_turso_listing  # injectable for tests
        self._dynamo_write = stores.write_dynamo_listing  # injectable for tests

    def _source_id(self, entry) -> str:
        return f"{_PREFIX.get(entry.source, 'min')}:{entry.firm_key()}"

    def resolve(self, entry) -> str | None:
        sid = self._source_id(entry)
        found = self.sb.table("listings").select("id").eq("source_id", sid).execute()
        if found.data:
            self.last_outcome = "existing"
            self.last_strength = "strong"
            return found.data[0]["id"]

        # Try to attach to an existing catalog listing before creating a new one.
        if self.matcher is not None:
            mid = self.matcher.match(entry)
            if mid:
                self.last_outcome = "matched"
                # gtin/exact = strong; fuzzy name match risks wrong entity -> weak.
                tier = getattr(self.matcher, "last_tier", None)
                self.last_strength = "strong" if tier in ("gtin", "exact") else "weak"
                # The matched listing lives in the DynamoDB/Turso catalog but may
                # have no Supabase row; facts.listing_id FKs to Supabase listings,
                # so mirror it in (idempotent on id) before the fact is written.
                if self.write:
                    self._ensure_supabase_listing(mid, entry)
                return mid

        if not self.write:
            logger.info(f"[dry] would create listing {sid}")
            self.last_outcome = "would_create"
            self.last_strength = "strong"
            return None

        lid = str(uuid.uuid4())
        # Parentless listings can only be 'business' (validate_listing_hierarchy
        # trigger rejects standalone brand/product). The flagged firm IS a business.
        entity_type = "business"
        name = (entry.marka or entry.firma)[:255]
        listing = {
            "id": lid,
            "name": name,
            "slug": listing_slug(name, lid),
            "entity_type": entity_type,
            "status": "active",
            "source": f"ministry:{entry.source}",
            "source_id": sid,
            "city_code": province_to_code(entry.province),
            "description": entry.firma,
        }
        ins = self.sb.table("listings").upsert(listing, on_conflict="source_id").execute()
        lid = ins.data[0]["id"]
        listing["id"] = lid

        # Enrich with a real catalog category (best-effort) so the created
        # listing is browseable, not search-by-name only.
        cat = self._resolve_category(entry.category_hint)
        category_slug = cat["slug"] if cat else None
        try:
            self._dynamo_write(self.dynamo, listing, category_slug)
        except Exception as e:
            logger.error(f"Dynamo write failed for {sid}: {e}")
        try:
            self._turso(listing, category_slug)
        except Exception as e:
            logger.error(f"Turso write failed for {sid}: {e}")
        if cat:
            try:
                self.sb.table("listing_categories").insert({
                    "listing_id": lid, "category_id": cat["id"], "is_primary": True,
                }).execute()
            except Exception as e:
                logger.warning(f"listing_categories insert failed for {lid}: {e}")
        self.last_outcome = "created"
        self.last_strength = "strong"  # our own dedicated listing — no mis-attach risk
        return lid

    def _ensure_supabase_listing(self, lid, entry) -> None:
        """Materialize a Supabase listings row for a matched catalog listing so the
        fact FK resolves. The 2M catalog lives in DynamoDB/Turso only; a matched id
        has no Supabase row until mirrored here. Uses the matcher's candidate fields
        when known (name tiers), else entry-derived (gtin tier). Idempotent on id."""
        cand = getattr(self.matcher, "last_match", None)
        cand = cand if isinstance(cand, dict) else {}
        name = (cand.get("name") or entry.marka or entry.firma or "?")[:255]
        city_code = cand.get("city_code") or province_to_code(getattr(entry, "province", None))
        row = {
            "id": lid,
            "name": name,
            "slug": listing_slug(name, lid),
            # Coerce to 'business': a parentless mirror row can't be brand/product
            # (validate_listing_hierarchy). The id still links to the catalog entity.
            "entity_type": "business",
            "status": "active",
            "source": "catalog",
            "city_code": city_code,
        }
        try:
            self.sb.table("listings").upsert(row, on_conflict="id").execute()
        except Exception as e:
            logger.error(f"Supabase mirror upsert failed for matched {lid}: {e}")

    def _resolve_category(self, hint) -> dict | None:
        """Map a source product-group string to a live catalog category, or None.
        Never raises — enrichment failure must not block listing creation."""
        if not hint:
            return None
        cr = self.category_resolver or self._default_category_resolver()
        if cr is None:
            return None
        try:
            return cr.resolve(hint)
        except Exception as e:
            logger.warning(f"category resolve failed for {hint!r}: {e}")
            return None

    @staticmethod
    def _default_category_resolver():
        global _DEFAULT_CAT_RESOLVER
        if _DEFAULT_CAT_RESOLVER is None:
            try:
                from ministry_facts.core.catalog_category import CategoryResolver
                _DEFAULT_CAT_RESOLVER = CategoryResolver(stores.fetch_categories)
            except Exception:
                return None
        return _DEFAULT_CAT_RESOLVER
