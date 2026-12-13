-- mobile/db/ledger_09_nonresponse.sql
-- Evidence-ledger M1. Non-response loop backing store + triggers. Public "işletme henüz yanıt
-- vermedi" indicator (neutral, no countdown) is rendered at the M2 display layer, gated on an
-- approved listing claim (so it only shows for listings that actually have an owner) and MUST be
-- byte-identical for subscriber and non-subscriber listings (revenue-wall invariant). This file only
-- provides the data + enqueue/stamp plumbing. Idempotent.
CREATE TABLE IF NOT EXISTS public.listing_owner_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  subject_type text NOT NULL CHECK (subject_type IN ('record','review')),
  subject_id uuid NOT NULL,
  notified_at timestamptz DEFAULT now(),
  first_response_at timestamptz,
  UNIQUE (subject_type, subject_id)
);
ALTER TABLE public.listing_owner_notifications ENABLE ROW LEVEL SECURITY;
-- Owner read policy is added in M2 alongside the owner UI. Writes here are service/DEFINER only.

-- Enqueue a notification row when a record (fact) or review is created. Enqueues for every listing;
-- the claimed-only filter is applied at the M2 display layer (harmless: unclaimed listings have no
-- owner to read it).
CREATE OR REPLACE FUNCTION public.ledger_enqueue_owner_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.listing_owner_notifications (listing_id, subject_type, subject_id)
  VALUES (NEW.listing_id, TG_ARGV[0], NEW.id)
  ON CONFLICT (subject_type, subject_id) DO NOTHING;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_ledger_enqueue_record ON public.facts;
CREATE TRIGGER trg_ledger_enqueue_record AFTER INSERT ON public.facts
  FOR EACH ROW EXECUTE FUNCTION public.ledger_enqueue_owner_notification('record');

DROP TRIGGER IF EXISTS trg_ledger_enqueue_review ON public.reviews;
CREATE TRIGGER trg_ledger_enqueue_review AFTER INSERT ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.ledger_enqueue_owner_notification('review');

-- Stamp first_response_at when the owner replies. Two separate functions (fact side reads
-- NEW.fact_id, review side reads NEW.review_id) — no dynamic SQL for the two-case column split.
CREATE OR REPLACE FUNCTION public.ledger_stamp_first_response_fact()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.listing_owner_notifications
     SET first_response_at = COALESCE(first_response_at, now())
   WHERE subject_type = 'record' AND subject_id = NEW.fact_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.ledger_stamp_first_response_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.listing_owner_notifications
     SET first_response_at = COALESCE(first_response_at, now())
   WHERE subject_type = 'review' AND subject_id = NEW.review_id;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_ledger_stamp_fact_resp ON public.fact_responses;
CREATE TRIGGER trg_ledger_stamp_fact_resp AFTER INSERT ON public.fact_responses
  FOR EACH ROW EXECUTE FUNCTION public.ledger_stamp_first_response_fact();

DROP TRIGGER IF EXISTS trg_ledger_stamp_review_resp ON public.review_responses;
CREATE TRIGGER trg_ledger_stamp_review_resp AFTER INSERT ON public.review_responses
  FOR EACH ROW EXECUTE FUNCTION public.ledger_stamp_first_response_review();
