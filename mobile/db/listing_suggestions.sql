-- mobile/db/listing_suggestions.sql — user-submitted "this business/product is missing"
-- suggestions + admin triage queue + atomic approve/reject RPC. Idempotent.
--
-- WHY: the catalog is scraper-fed (DynamoDB/Turso serving + Supabase listings as the
-- review/fact host). A user who searches for a place we don't have had NO way to tell
-- us — every empty state dead-ended. This adds the front door: any authenticated user
-- files a PENDING suggestion; admins triage it in /yonetim/onerilen. Approving creates
-- a real public.listings row (status='active', source='user_suggestion') so the place
-- gets a home page and can receive reviews/facts immediately. (Surfacing it in catalog
-- SEARCH is a separate step — search reads DynamoDB, not Supabase listings — so approval
-- makes it linkable/reviewable now; pushing it into the catalog index stays a scraper job.)
--
-- Run order: AFTER db/tables.sql (needs public.listings + public.cities),
-- db/policies.sql (needs private.is_admin) and db/ministry_facts.sql (needs the
-- listings.source / listings.source_id columns). Idempotent; apply before going live.

-- =====================================================
-- slugify helper (Turkish-aware, deterministic)
-- =====================================================
-- lower() is locale-dependent for İ/I in Postgres, so transliterate the Turkish
-- letters explicitly BEFORE lowercasing, then collapse to an ascii slug.
CREATE OR REPLACE FUNCTION private.slugify(p_text TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(
    NULLIF(
      trim(BOTH '-' FROM regexp_replace(
        lower(translate(p_text, 'ÇĞİIÖŞÜçğıiöşü', 'cgiiosucgiiosu')),
        '[^a-z0-9]+', '-', 'g'
      )),
      ''
    ),
    'liste'
  );
$$;

-- =====================================================
-- Ensure the listings provenance columns exist (normally added by
-- ministry_facts.sql). decide_suggestion() writes source/source_id on approval;
-- adding them here makes approval independent of migration run-order.
-- =====================================================
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS source_id TEXT;

-- =====================================================
-- Relax the listings hierarchy trigger for user-suggested product/brand rows.
-- =====================================================
-- The base validate_listing_hierarchy() (db/fixes.sql) rejects any parentless
-- brand/product ("brands must belong to a company", "products must belong to a
-- brand"). But a user who reports a MISSING product/brand has no known parent —
-- decide_suggestion() creates the row parentless, and enrichment attaches a
-- parent later. Without this carve-out, approving a product/brand suggestion
-- throws and the suggestion is stuck 'pending' forever. This CREATE OR REPLACE
-- supersedes fixes.sql's definition: identical EXCEPT parentless brand/product
-- is allowed when source='user_suggestion'. All other paths keep the strict rule.
CREATE OR REPLACE FUNCTION validate_listing_hierarchy()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_parent_type TEXT;
  v_parent_has_location BOOLEAN;
BEGIN
  -- CASE 1: No parent
  IF NEW.parent_id IS NULL THEN
    CASE NEW.entity_type
      WHEN 'business' THEN
        NULL; -- company (no location) or standalone (with location)
      WHEN 'brand' THEN
        IF COALESCE(NEW.source, '') <> 'user_suggestion' THEN
          RAISE EXCEPTION 'Brands must belong to a company (business)';
        END IF;
      WHEN 'product' THEN
        IF COALESCE(NEW.source, '') <> 'user_suggestion' THEN
          RAISE EXCEPTION 'Products must belong to a brand or company';
        END IF;
    END CASE;
    RETURN NEW;
  END IF;

  -- CASE 2: Has parent - validate relationship (unchanged from fixes.sql)
  SELECT entity_type, (city_code IS NOT NULL)
  INTO v_parent_type, v_parent_has_location
  FROM listings WHERE id = NEW.parent_id;

  IF v_parent_type IS NULL THEN
    RAISE EXCEPTION 'Parent listing not found';
  END IF;
  IF NEW.parent_id = NEW.id THEN
    RAISE EXCEPTION 'Listing cannot be its own parent';
  END IF;

  CASE NEW.entity_type
    WHEN 'business' THEN
      IF v_parent_type != 'business' THEN
        RAISE EXCEPTION 'Branches can only belong to companies (business without location)';
      END IF;
      IF v_parent_has_location THEN
        RAISE EXCEPTION 'Branches can only belong to companies, not other branches';
      END IF;
      IF NEW.city_code IS NULL THEN
        RAISE EXCEPTION 'Branches must have a location (city_code required)';
      END IF;
    WHEN 'brand' THEN
      IF v_parent_type != 'business' THEN
        RAISE EXCEPTION 'Brands can only belong to companies (business)';
      END IF;
      IF v_parent_has_location THEN
        RAISE EXCEPTION 'Brands can only belong to companies, not branches';
      END IF;
      IF NEW.city_code IS NOT NULL THEN
        RAISE EXCEPTION 'Brands cannot have a location';
      END IF;
    WHEN 'product' THEN
      IF v_parent_type = 'business' AND v_parent_has_location THEN
        RAISE EXCEPTION 'Products can only belong to brands or companies, not branches';
      END IF;
      IF v_parent_type NOT IN ('brand', 'business') THEN
        RAISE EXCEPTION 'Products can only belong to brands or companies';
      END IF;
      IF NEW.city_code IS NOT NULL THEN
        RAISE EXCEPTION 'Products cannot have a location';
      END IF;
  END CASE;

  RETURN NEW;
END;
$$;

-- =====================================================
-- LISTING SUGGESTIONS (report a missing business / product / brand)
-- =====================================================
CREATE TABLE IF NOT EXISTS public.listing_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  suggested_by UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 200),
  entity_type TEXT NOT NULL DEFAULT 'business' CHECK (entity_type IN ('business', 'product', 'brand')),
  -- Location: required for businesses (enforced at approval), optional otherwise.
  city_code CHAR(2) REFERENCES public.cities(code),
  category_hint TEXT CHECK (category_hint IS NULL OR char_length(category_hint) <= 120),
  -- Free-form: address, website, or any detail that helps us find/verify it.
  note TEXT CHECK (note IS NULL OR char_length(note) <= 500),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  -- Set when an admin approves: the listing this suggestion became.
  resulting_listing_id UUID REFERENCES public.listings(id),
  decided_by UUID REFERENCES public.users(id),
  decided_at TIMESTAMPTZ,
  decision_reason TEXT CHECK (decision_reason IS NULL OR char_length(decision_reason) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_listing_suggestions_status
  ON public.listing_suggestions(status) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_listing_suggestions_suggester
  ON public.listing_suggestions(suggested_by);

ALTER TABLE public.listing_suggestions ENABLE ROW LEVEL SECURITY;

-- A user files suggestions for themselves only, and only as a fresh PENDING row:
-- pinning the decision/audit columns stops a direct API caller from POSTing a
-- pre-"approved" row (or forging decided_by/resulting_listing_id) to pollute the
-- admin queue. Real decisions flow through decide_suggestion() (SECURITY DEFINER).
DROP POLICY IF EXISTS listing_suggestions_insert_self ON public.listing_suggestions;
CREATE POLICY listing_suggestions_insert_self ON public.listing_suggestions
  FOR INSERT WITH CHECK (
    suggested_by = auth.uid()
    AND status = 'pending'
    AND resulting_listing_id IS NULL
    AND decided_by IS NULL
    AND decided_at IS NULL
    AND decision_reason IS NULL
  );

-- Submitter sees their own; admins see all (the triage queue).
DROP POLICY IF EXISTS listing_suggestions_select ON public.listing_suggestions;
CREATE POLICY listing_suggestions_select ON public.listing_suggestions
  FOR SELECT USING (suggested_by = auth.uid() OR private.is_admin(auth.uid()));

-- Only admins triage. Decisions flow through decide_suggestion() (SECURITY DEFINER),
-- but keep an admin UPDATE/DELETE policy for manual cleanup, mirroring content_reports.
DROP POLICY IF EXISTS listing_suggestions_admin_write ON public.listing_suggestions;
CREATE POLICY listing_suggestions_admin_write ON public.listing_suggestions
  FOR UPDATE USING (private.is_admin(auth.uid())) WITH CHECK (private.is_admin(auth.uid()));
DROP POLICY IF EXISTS listing_suggestions_admin_delete ON public.listing_suggestions;
CREATE POLICY listing_suggestions_admin_delete ON public.listing_suggestions
  FOR DELETE USING (private.is_admin(auth.uid()));

GRANT SELECT, INSERT ON public.listing_suggestions TO authenticated;
GRANT UPDATE, DELETE ON public.listing_suggestions TO authenticated; -- gated to admins by RLS

-- =====================================================
-- Anti-spam: cap pending suggestions per user + reject same-user duplicates.
-- =====================================================
-- Keeps one abusive/confused account from flooding the triage queue. Fires only
-- on INSERT of user rows; decide_suggestion() writes to public.listings, not to
-- this table, so approvals are unaffected. SECURITY DEFINER so the count/dup
-- lookups see all rows regardless of the caller's RLS view. Admins are exempt
-- (they don't file suggestions; the trigger only bites the direct user path).
CREATE OR REPLACE FUNCTION public.enforce_listing_suggestion_limits()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pending int;
BEGIN
  SELECT count(*) INTO v_pending
    FROM public.listing_suggestions
   WHERE suggested_by = NEW.suggested_by AND status = 'pending';
  IF v_pending >= 15 THEN
    RAISE EXCEPTION 'too many pending suggestions (max 15)'
      USING ERRCODE = '53400', HINT = 'wait for review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.listing_suggestions
     WHERE suggested_by = NEW.suggested_by
       AND status = 'pending'
       AND entity_type = NEW.entity_type
       AND lower(name) = lower(NEW.name)
       AND coalesce(city_code, '') = coalesce(NEW.city_code, '')
  ) THEN
    RAISE EXCEPTION 'duplicate pending suggestion' USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_listing_suggestion_limits ON public.listing_suggestions;
CREATE TRIGGER trg_listing_suggestion_limits
  BEFORE INSERT ON public.listing_suggestions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_listing_suggestion_limits();

-- =====================================================
-- Atomic admin decision RPC
-- =====================================================
-- Approves or rejects a pending suggestion in one transaction. Mirrors the
-- public.decide_report / public.decide_claim pattern: lives in `public` so PostgREST
-- exposes it; safety comes from the in-body is_admin guard (NOT obscurity).
--   p_action = 'approve' -> create a public.listings row (status='active',
--                           source='user_suggestion') + link it back, mark approved.
--   p_action = 'reject'  -> mark rejected (optional reason), no listing created.
CREATE OR REPLACE FUNCTION public.decide_suggestion(
  p_suggestion UUID,
  p_action TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE
  v_status TEXT;
  v_name TEXT;
  v_entity TEXT;
  v_city CHAR(2);
  v_by UUID;
  v_listing UUID;
BEGIN
  IF NOT private.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'invalid action: %', p_action USING ERRCODE = '22023';
  END IF;

  SELECT status, name, entity_type, city_code, suggested_by
    INTO v_status, v_name, v_entity, v_city, v_by
    FROM public.listing_suggestions WHERE id = p_suggestion FOR UPDATE;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'suggestion not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_status <> 'pending' THEN
    RAISE EXCEPTION 'suggestion already decided' USING ERRCODE = '22023';
  END IF;

  IF p_action = 'approve' THEN
    -- listings.location_check: businesses must carry a city_code.
    IF v_entity = 'business' AND v_city IS NULL THEN
      RAISE EXCEPTION 'business suggestion needs a city before approval' USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.listings (name, slug, entity_type, city_code, status, source, source_id, created_by)
    VALUES (
      v_name,
      private.slugify(v_name) || '-' || left(replace(p_suggestion::text, '-', ''), 12),
      v_entity,
      v_city,
      'active',
      'user_suggestion',
      p_suggestion::text,
      v_by
    )
    RETURNING id INTO v_listing;

    UPDATE public.listing_suggestions
       SET status = 'approved',
           resulting_listing_id = v_listing,
           decided_by = auth.uid(),
           decided_at = now(),
           decision_reason = p_reason
     WHERE id = p_suggestion;
    RETURN v_listing;
  ELSE
    UPDATE public.listing_suggestions
       SET status = 'rejected',
           decided_by = auth.uid(),
           decided_at = now(),
           decision_reason = p_reason
     WHERE id = p_suggestion;
    RETURN NULL;
  END IF;
END $$;

-- Revoke anon BY NAME too, not only via PUBLIC: Supabase's blanket "grant execute
-- on all functions to anon" leaves a DIRECT anon grant that FROM PUBLIC won't strip
-- (the is_admin guard still blocks anon, but least privilege = no EXECUTE at all).
REVOKE EXECUTE ON FUNCTION public.decide_suggestion(UUID, TEXT, TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.decide_suggestion(UUID, TEXT, TEXT) TO authenticated;
