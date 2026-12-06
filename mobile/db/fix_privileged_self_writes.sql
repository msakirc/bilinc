-- SECURITY FIX — privilege self-escalation via subscriptions & listings.
-- Third in the series — see fix_users_rls_selfescalation.sql and
-- fix_facts_reviews_rls_selfescalation.sql. Same class: an ownership-gated UPDATE
-- policy (no column restriction) + `authenticated` column UPDATE grants let an end
-- user self-write columns they must never control.
--
-- subscriptions: subscriptions_update_own (auth.uid() = user_id) + grants on
--   tier / status / current_period_* / payment_* / started_at  -> a user can FORGE a
--   paid tier and 'active' status for free with the anon key:
--     PATCH /rest/v1/subscriptions?id=eq.<own>  {"tier":"enterprise","status":"active",
--       "current_period_end":"2099-01-01"}   -> direct revenue loss.
--   Legit writers: the payment webhook / service_role and admin (both exempt below).
--
-- listings: listings_update_creator (auth.uid() = created_by) and listings_update_owner
--   (verified owner) + grants on average_rating / total_reviews / status / merged_into_id /
--   created_by / source / source_id / entity_type  -> the creator of a user-added business
--   (or a verified owner) can forge their listing's rating + review count, flip status, or
--   REDIRECT the listing via merged_into_id. average_rating/total_reviews are maintained by
--   the SECURITY DEFINER stats trigger (private.update_listing_stats, owner postgres) which
--   stays exempt; status/merges/source are admin / service_role (dedup) writes.
--
-- Mechanism (identical to the prior two fixes): a BEFORE UPDATE SECURITY INVOKER trigger
-- guards the privileged columns and polices only current_user = 'authenticated' (a direct
-- end-user PostgREST write). SECURITY DEFINER system triggers run as their owner, service_role
-- is its own role, and an admin acting via JWT passes the user_type = 'admin' check — all
-- exempt, so payment flows, dedup, the stats trigger, and admin tooling keep working.
-- Idempotent.

-- ── Subscriptions ───────────────────────────────────────────────────────────
create or replace function public.prevent_subscription_self_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare caller_type text;
begin
  if new.tier                 is distinct from old.tier
     or new.status               is distinct from old.status
     or new.current_period_start is distinct from old.current_period_start
     or new.current_period_end   is distinct from old.current_period_end
     or new.payment_id           is distinct from old.payment_id
     or new.payment_provider     is distinct from old.payment_provider
     or new.started_at           is distinct from old.started_at then

    if current_user = 'authenticated' then
      select user_type into caller_type from public.users where id = auth.uid();
      if coalesce(caller_type, '') <> 'admin' then
        raise exception
          'not authorized to modify subscription entitlement fields (tier / status / period / payment)';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_prevent_subscription_self_write on public.subscriptions;
create trigger trg_prevent_subscription_self_write
  before update on public.subscriptions
  for each row execute function public.prevent_subscription_self_write();

-- ── Listings ────────────────────────────────────────────────────────────────
create or replace function public.prevent_listing_privileged_self_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare caller_type text;
begin
  if new.average_rating  is distinct from old.average_rating
     or new.total_reviews  is distinct from old.total_reviews
     or new.status         is distinct from old.status
     or new.merged_into_id is distinct from old.merged_into_id
     or new.created_by     is distinct from old.created_by
     or new.entity_type    is distinct from old.entity_type
     or new.source         is distinct from old.source
     or new.source_id      is distinct from old.source_id then

    if current_user = 'authenticated' then
      select user_type into caller_type from public.users where id = auth.uid();
      if coalesce(caller_type, '') <> 'admin' then
        raise exception
          'not authorized to modify privileged listing fields (rating/review aggregates, status, merge, source, created_by, entity_type)';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_prevent_listing_privileged_self_write on public.listings;
create trigger trg_prevent_listing_privileged_self_write
  before update on public.listings
  for each row execute function public.prevent_listing_privileged_self_write();

-- Legit owner/creator edits to non-guarded listing columns (name, description, address,
-- lat/long, slug) still pass. If a business-owner panel path legitimately needs to write a
-- guarded column, move it to a service_role / admin RPC before relying on this.
