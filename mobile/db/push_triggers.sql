-- mobile/db/push_triggers.sql — domain events → push-notify Edge Function.
-- Fires a push when: a review is posted on an owned listing (newReviews), a fact
-- is verified (factVerifications), or a contribution receives a vote
-- (voteNotifications). Idempotent. Apply AFTER push_tokens.sql.
--
-- REQUIRES, to actually deliver:
--   1. extension pg_net (created below).
--   2. the push-notify Edge Function deployed.
--   3. two rows in private.app_config (so the secret never lives in a trigger
--      body, and — unlike ALTER DATABASE SET — no superuser is needed):
--        insert into private.app_config(key,value) values
--          ('push_notify_url','https://<ref>.functions.supabase.co/push-notify'),
--          ('push_notify_secret','<PUSH_NOTIFY_SECRET>')
--        on conflict (key) do update set value = excluded.value;
--
-- SAFETY: send_push and every trigger function swallow ALL exceptions and no-op
-- when the config rows are absent, so a push failure (or the function not being
-- deployed yet) can NEVER block or roll back the underlying review/fact/vote write.

create extension if not exists pg_net;

-- Internal config store for the notification dispatch. Lives in the `private`
-- schema (never exposed via PostgREST) and readable only by the SECURITY DEFINER
-- functions below; explicitly revoked from app roles as defence in depth.
create table if not exists private.app_config (
  key   text primary key,
  value text not null
);
revoke all on private.app_config from anon, authenticated;

-- Central fire-and-forget dispatch. Reads url + secret from private.app_config;
-- missing config or a transport error is swallowed.
create or replace function private.send_push(
  p_recipient uuid,
  p_type      text,
  p_title     text,
  p_body      text,
  p_data      jsonb default '{}'::jsonb
) returns void as $$
declare
  v_url    text;
  v_secret text;
begin
  select value into v_url    from private.app_config where key = 'push_notify_url';
  select value into v_secret from private.app_config where key = 'push_notify_secret';
  if p_recipient is null or v_url is null or v_url = '' or v_secret is null or v_secret = '' then
    return;
  end if;
  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    body    := jsonb_build_object(
      'recipient_id', p_recipient,
      'type',         p_type,
      'title',        p_title,
      'body',         p_body,
      'data',         coalesce(p_data, '{}'::jsonb)
    )
  );
exception when others then
  return; -- never let notification delivery break the triggering write
end;
$$ language plpgsql security definer set search_path = public, private;

-- ── newReviews: notify every verified owner of the reviewed listing ──
create or replace function private.notify_new_review() returns trigger as $$
declare
  r record;
begin
  if NEW.status is distinct from 'active' then
    return NEW;
  end if;
  for r in
    select user_id
    from public.listing_claims
    where listing_id = NEW.listing_id and role = 'owner' and status = 'verified'
  loop
    if r.user_id <> NEW.user_id then
      perform private.send_push(
        r.user_id, 'newReviews',
        'Yeni değerlendirme', 'İşletmenize yeni bir değerlendirme geldi',
        jsonb_build_object('listingId', NEW.listing_id, 'reviewId', NEW.id)
      );
    end if;
  end loop;
  return NEW;
exception when others then
  return NEW;
end;
$$ language plpgsql security definer set search_path = public, private;

drop trigger if exists trg_notify_new_review on public.reviews;
create trigger trg_notify_new_review
  after insert on public.reviews
  for each row execute function private.notify_new_review();

-- ── factVerifications: notify the author when their fact flips to verified ──
create or replace function private.notify_fact_verified() returns trigger as $$
begin
  if NEW.verification_status = 'verified'
     and OLD.verification_status is distinct from 'verified' then
    perform private.send_push(
      NEW.user_id, 'factVerifications',
      'Bilgi doğrulandı', 'Paylaştığınız bilgi doğrulandı',
      jsonb_build_object('listingId', NEW.listing_id, 'factId', NEW.id)
    );
  end if;
  return NEW;
exception when others then
  return NEW;
end;
$$ language plpgsql security definer set search_path = public, private;

drop trigger if exists trg_notify_fact_verified on public.facts;
create trigger trg_notify_fact_verified
  after update on public.facts
  for each row execute function private.notify_fact_verified();

-- ── voteNotifications: notify the review author on a new vote (not self) ──
create or replace function private.notify_review_vote() returns trigger as $$
declare
  v_author uuid;
begin
  -- Only a positive (helpful) vote is worth a "your contribution got a vote"
  -- push; a downvote must not read as praise. (Re-votes via delete+re-add can
  -- still re-fire — acceptable; debounce belongs in the edge function if needed.)
  if NEW.vote_type is distinct from 'helpful' then
    return NEW;
  end if;
  select user_id into v_author from public.reviews where id = NEW.review_id;
  if v_author is not null and v_author <> NEW.user_id then
    perform private.send_push(
      v_author, 'voteNotifications',
      'Katkınız oy aldı', 'Değerlendirmeniz faydalı bulundu',
      jsonb_build_object('reviewId', NEW.review_id)
    );
  end if;
  return NEW;
exception when others then
  return NEW;
end;
$$ language plpgsql security definer set search_path = public, private;

drop trigger if exists trg_notify_review_vote on public.review_votes;
create trigger trg_notify_review_vote
  after insert on public.review_votes
  for each row execute function private.notify_review_vote();

-- ── voteNotifications: notify the fact author on a new vote (not self) ──
create or replace function private.notify_fact_vote() returns trigger as $$
declare
  v_author uuid;
begin
  if NEW.vote_type is distinct from 'helpful' then
    return NEW;
  end if;
  select user_id into v_author from public.facts where id = NEW.fact_id;
  if v_author is not null and v_author <> NEW.user_id then
    perform private.send_push(
      v_author, 'voteNotifications',
      'Katkınız oy aldı', 'Paylaştığınız bilgi oy aldı',
      jsonb_build_object('factId', NEW.fact_id)
    );
  end if;
  return NEW;
exception when others then
  return NEW;
end;
$$ language plpgsql security definer set search_path = public, private;

drop trigger if exists trg_notify_fact_vote on public.fact_votes;
create trigger trg_notify_fact_vote
  after insert on public.fact_votes
  for each row execute function private.notify_fact_vote();
