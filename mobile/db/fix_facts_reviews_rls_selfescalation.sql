-- SECURITY FIX — privilege self-escalation via the facts & reviews tables.
--
-- Found 2026-06-27 while hardening the edit-contribution lock. Same class as the
-- users-table hole (see fix_users_rls_selfescalation.sql): the *_update_own RLS
-- policies authorize the row by ownership (auth.uid() = user_id) but do NOT
-- restrict which columns may change, and role 'authenticated' holds column-level
-- UPDATE grants on sensitive columns. So an ordinary user can, with the anon key,
-- against their OWN row:
--
--   PATCH /rest/v1/facts?id=eq.<own>    {"verification_status":"verified"}  -> forge the verified badge
--   PATCH /rest/v1/facts?id=eq.<own>    {"is_flagged":false}                -> unflag moderated content
--   PATCH /rest/v1/facts?id=eq.<own>    {"helpful_count":9999}              -> inflate community signal
--   PATCH /rest/v1/reviews?id=eq.<own>  {"status":"active"} / {"is_flagged":false} / {"helpful_count":...}
--
-- verification_status drives the "verified" badge rendered ABOVE reviews and the
-- tağşiş/safety warnings, so forging it is a real integrity + liability hole.
--
-- The edit-lock trigger (edit_lock_after_vote.sql) guards only the author-editable
-- CONTENT columns (facts: statement/category; reviews: rating/content/title). It
-- does NOT cover these privileged columns — this migration closes them.
--
-- Mechanism (identical to the users fix): RLS WITH CHECK cannot reference OLD, so
-- column-level protection is enforced with a BEFORE UPDATE trigger. The
-- discriminator is current_user (the Postgres role), NOT auth.role() (a JWT claim
-- that would read 'authenticated' even inside a SECURITY DEFINER trigger and wrongly
-- block legitimate system writes):
--   * a direct end-user PostgREST write runs as role 'authenticated' -> policed;
--   * the SECURITY DEFINER triggers that legitimately bump these columns
--     (update_fact_verification_status, update_fact_helpful_count,
--      update_review_helpful_count — all owned by postgres) run as their owner -> exempt;
--   * service_role (admin tooling) -> exempt;
--   * an admin acting via their own JWT -> exempt via the user_type = 'admin' check.
--
-- These functions MUST be SECURITY INVOKER (the default) — a SECURITY DEFINER
-- function would see current_user as its own owner and the guard would never fire
-- for direct end-user writes. Idempotent.

-- ── Facts ───────────────────────────────────────────────────────────────────
create or replace function public.prevent_fact_privileged_self_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  caller_type text;
begin
  if new.verification_status is distinct from old.verification_status
     or new.helpful_count    is distinct from old.helpful_count
     or new.is_flagged       is distinct from old.is_flagged
     or new.truth_guarantee  is distinct from old.truth_guarantee then

    if current_user = 'authenticated' then
      select user_type into caller_type from public.users where id = auth.uid();
      if coalesce(caller_type, '') <> 'admin' then
        raise exception
          'not authorized to modify privileged fact fields (verification_status / helpful_count / is_flagged / truth_guarantee)';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_prevent_fact_privileged_self_write on public.facts;
create trigger trg_prevent_fact_privileged_self_write
  before update on public.facts
  for each row execute function public.prevent_fact_privileged_self_write();

-- ── Reviews ─────────────────────────────────────────────────────────────────
create or replace function public.prevent_review_privileged_self_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  caller_type text;
begin
  if new.helpful_count is distinct from old.helpful_count
     or new.is_flagged is distinct from old.is_flagged
     or new.status     is distinct from old.status then

    if current_user = 'authenticated' then
      select user_type into caller_type from public.users where id = auth.uid();
      if coalesce(caller_type, '') <> 'admin' then
        raise exception
          'not authorized to modify privileged review fields (helpful_count / is_flagged / status)';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_prevent_review_privileged_self_write on public.reviews;
create trigger trg_prevent_review_privileged_self_write
  before update on public.reviews
  for each row execute function public.prevent_review_privileged_self_write();

-- After applying, these PATCHes must fail for a normal user (verified manually with
-- an authenticated JWT, as with the users fix). Author content edits (rating/content/
-- title, statement/category) still work — they touch none of the guarded columns.
-- Admin moderation and the vote-denormalization triggers stay green (exempt as above).
