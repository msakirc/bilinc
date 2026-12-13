-- edit_contribution_columns.sql — completes the edit-contribution feature.
--   §5.3  facts.evidence_url  — the fact screen already collects an evidence link
--         but submitFact discarded it (no column). Persist it (create + edit).
--   §5.4  reviews.edited_at / facts.edited_at — a "(düzenlendi)" marker. updated_at
--         is unusable for this: the *_updated_at BEFORE-UPDATE triggers bump it on
--         ANY write, including the vote-count denorm, so it can't distinguish an
--         author edit from a community signal. edited_at is stamped ONLY when the
--         author changes their own content, by a server-side trigger (below) — so
--         it needs no client UPDATE grant and cannot be forged/cleared by the client.
-- Idempotent; apply before the edit-contribution UI ships evidence/edited.

ALTER TABLE public.reviews ADD COLUMN IF NOT EXISTS edited_at    timestamptz;
ALTER TABLE public.facts   ADD COLUMN IF NOT EXISTS edited_at    timestamptz;
ALTER TABLE public.facts   ADD COLUMN IF NOT EXISTS evidence_url text;

-- evidence_url is user free text rendered as a LINK on web. Without a bound it is
-- (a) a length-DoS vector via the direct API (ugc_constraints bounds statement but
-- not this new column) and (b) a stored-XSS vector — a javascript:/data: href.
-- Restrict to a sane length and http(s) only (NULL/absent stays allowed). Mirrors
-- the facts_statement_len style. Belt-and-suspenders: renderers must still validate.
ALTER TABLE public.facts DROP CONSTRAINT IF EXISTS facts_evidence_url_valid;
ALTER TABLE public.facts ADD CONSTRAINT facts_evidence_url_valid
  CHECK (evidence_url IS NULL OR (char_length(evidence_url) <= 2048 AND evidence_url ~* '^https?://'));

-- ── edited_at stampers (server-controlled; mirror the *_updated_at triggers) ──
-- Fires only when a CONTENT column changes. The edit-lock trigger
-- (reviews_lock_after_vote / facts_lock_after_vote) already aborts content edits
-- once a vote exists, so edited_at can only ever be set by a legit pre-vote edit.
CREATE OR REPLACE FUNCTION public.set_review_edited_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.rating IS DISTINCT FROM OLD.rating
     OR NEW.title  IS DISTINCT FROM OLD.title THEN
    NEW.edited_at := now();
  ELSE
    -- Server-authoritative: on any non-content update, keep the stored value so a
    -- client (which has a table-level UPDATE grant) can't forge or clear the marker.
    NEW.edited_at := OLD.edited_at;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reviews_set_edited_at ON public.reviews;
CREATE TRIGGER reviews_set_edited_at BEFORE UPDATE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.set_review_edited_at();

CREATE OR REPLACE FUNCTION public.set_fact_edited_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.statement IS DISTINCT FROM OLD.statement
     OR NEW.category IS DISTINCT FROM OLD.category THEN
    NEW.edited_at := now();
  ELSE
    -- Server-authoritative (see set_review_edited_at): client can't forge/clear it.
    NEW.edited_at := OLD.edited_at;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS facts_set_edited_at ON public.facts;
CREATE TRIGGER facts_set_edited_at BEFORE UPDATE ON public.facts
  FOR EACH ROW EXECUTE FUNCTION public.set_fact_edited_at();

-- ── grants ───────────────────────────────────────────────────────────────────
-- authenticated may write evidence_url (create + edit); it is publicly readable
-- like the rest of a fact. edited_at is read-only to clients (trigger-set), so
-- only SELECT is granted.
GRANT INSERT (evidence_url), UPDATE (evidence_url) ON public.facts TO authenticated;
GRANT SELECT (evidence_url, edited_at)             ON public.facts TO anon, authenticated;
GRANT SELECT (edited_at)                           ON public.reviews TO anon, authenticated;
