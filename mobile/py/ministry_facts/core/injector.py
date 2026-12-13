"""Idempotent fact insertion: facts + fact_sources."""
import logging
from ministry_facts.core.statement import build_statement
from ministry_facts.core.category import map_category
from ministry_facts.core.product_key import (
    product_tokens, identity_tokens_from_statement, dedup_eligible,
)

logger = logging.getLogger("ministry.injector")


class Injector:
    def __init__(self, supabase, system_user_id: str, write: bool,
                 listing_name: str | None = None, listing_slug_val: str | None = None,
                 verification_status: str = "verified", truth_guarantee: bool = True):
        self.sb = supabase
        self.sys = system_user_id
        self.write = write
        self.listing_name = listing_name
        self.listing_slug = listing_slug_val
        # Weak (fuzzy) entity matches land as needs_review without a truth
        # guarantee so a wrong attach never becomes a verified/libel-grade fact.
        self.verification_status = verification_status
        self.truth_guarantee = truth_guarantee

    def inject(self, entry, listing_id: str) -> str:
        ext = entry.external_key()
        dup = (self.sb.table("fact_sources").select("id")
               .eq("source", entry.source).eq("external_key", ext).execute())
        if dup.data:
            return "skipped"
        if not self.write:
            return "dry"

        # Product-level de-dup: another lot / grammage spelling / word order /
        # cross-source record of the SAME product on this listing collapses into
        # one fact; the extra lot becomes a fact_sources row (re-run idempotency).
        # Identity is an order-independent product token set (product_key), so
        # "1000G" vs "1KG" and Marka/UrunAdi rearrangement merge, while descriptive
        # modifiers (TAZE, TAM YAĞLI, ...) stay distinct. Violation is NOT part of
        # the key: same product, different violations => one fact (evidence in
        # fact_sources). No facts UPDATE here — statement is left as-is (the
        # edit-lock trigger blocks statement edits on verified facts anyway).
        entry_key = (product_tokens(entry.marka or entry.firma, entry.urun)
                     if dedup_eligible(entry.source) else frozenset())
        if entry_key:
            existing = (self.sb.table("facts").select("id, statement")
                        .eq("listing_id", listing_id).execute())
            for row in (existing.data or []):
                if identity_tokens_from_statement(row.get("statement")) == entry_key:
                    self.sb.table("fact_sources").insert({
                        "fact_id": row["id"], "source": entry.source,
                        "external_key": ext, "source_url": entry.source_url,
                        "raw_json": entry.raw,
                    }).execute()
                    return "deduped"

        fact = {
            "listing_id": listing_id,
            "user_id": self.sys,
            "statement": build_statement(entry),
            "category": map_category(entry),
            "verification_status": self.verification_status,
            "truth_guarantee": self.truth_guarantee,
            "is_flagged": False,
            "listing_name": self.listing_name,
            "listing_slug": self.listing_slug,
        }
        res = self.sb.table("facts").insert(fact).execute()
        fact_id = res.data[0]["id"]
        try:
            self.sb.table("fact_sources").insert({
                "fact_id": fact_id, "source": entry.source, "external_key": ext,
                "source_url": entry.source_url, "raw_json": entry.raw,
            }).execute()
        except Exception:
            # Compensate: avoid an orphan fact with no idempotency record
            # (which would be re-inserted on the next run).
            try:
                self.sb.table("facts").delete().eq("id", fact_id).execute()
            except Exception:
                logger.error(f"Orphaned fact {fact_id} (fact_sources insert failed, "
                             f"cleanup also failed) for {entry.source}:{ext}")
            raise
        return "inserted"
