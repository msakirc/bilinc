-- mobile/db/delete_account.sql — self-service account deletion (KVKK right-to-erasure
-- + Apple guideline 5.1.1(v) / Google Play account-deletion requirement). Idempotent.
--
-- public.users.id is NOT FK-linked to auth.users (it's a bare PK seeded from the auth
-- id), so deleting auth.users does NOT cascade to public.users — both must be removed
-- explicitly. The 8 user_id ON DELETE CASCADE children (user_security, listing_claims,
-- reviews, review_votes, facts, fact_checks, fact_votes, subscriptions) go automatically
-- when public.users is deleted. The remaining references to users(id) have NO cascade and
-- are handled below: attribution columns are anonymized (SET NULL, content survives),
-- NOT NULL author columns (listing_edits, review/fact responses) are deleted.

CREATE OR REPLACE FUNCTION public.delete_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, storage
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Anonymize attribution: keep the shared/community content, drop the link to the user.
  UPDATE public.listings        SET created_by  = NULL WHERE created_by  = v_uid;
  UPDATE public.listing_contacts SET updated_by = NULL WHERE updated_by  = v_uid;
  UPDATE public.listing_photos  SET uploaded_by = NULL WHERE uploaded_by = v_uid;
  UPDATE public.listing_claims  SET verified_by = NULL WHERE verified_by = v_uid;
  UPDATE public.listing_edits   SET reviewed_by = NULL WHERE reviewed_by = v_uid;

  -- Delete the user's own NOT NULL / non-cascade authored rows.
  DELETE FROM public.listing_edits    WHERE user_id = v_uid;
  DELETE FROM public.review_responses WHERE user_id = v_uid;
  DELETE FROM public.fact_responses   WHERE user_id = v_uid;

  -- Media erasure happens CLIENT-SIDE (DatabaseService.purgeMyStorage) before this RPC:
  -- recent Supabase blocks direct DELETE on storage.objects ("Direct deletion from
  -- storage tables is not allowed. Use the Storage API instead." / SQLSTATE 42501) — and
  -- only the Storage API removes the underlying S3 blob, so a SQL delete could never fully
  -- erase anyway. This guarded DELETE is a harmless no-op backstop (in case a future/
  -- service-role caller is permitted); it must never abort the DB + auth erasure.
  BEGIN
    DELETE FROM storage.objects WHERE owner = v_uid;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- expected: storage erasure is done via the Storage API client-side
  END;

  -- Removes the profile + cascades the 8 ON DELETE CASCADE children.
  DELETE FROM public.users WHERE id = v_uid;

  -- Removes the auth identity (sessions/identities cascade within the auth schema)
  -- so the account can never be logged into again.
  DELETE FROM auth.users WHERE id = v_uid;
END;
$$;

-- Authenticated-only; the body derives the target strictly from auth.uid(), so a caller
-- can only ever delete themselves (no parameter to spoof another user).
REVOKE ALL ON FUNCTION public.delete_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_account() TO authenticated;
