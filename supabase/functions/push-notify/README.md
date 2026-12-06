# push-notify Edge Function

Delivers a single push-notification event to a user's registered devices via the
[Expo Push API](https://docs.expo.dev/push-notifications/sending-notifications/),
honouring their `user_notification_prefs` and pruning dead tokens.

- `logic.ts` — framework-free pure logic (pref gating, message building, chunking,
  receipt handling). Unit-tested from the mobile jest suite:
  `mobile/src/lib/__tests__/pushLogic.test.ts`.
- `index.ts` — thin Deno handler (auth, DB reads/writes, batching).

## Deploy

**Deployed to prod (kofx) 2026-07-17** with `--no-verify-jwt` (pg_net calls carry
no bearer; the `x-push-secret` header is the gate). To redeploy:

```bash
# from repo root; SUPABASE_ACCESS_TOKEN in env (see mobile/py/.env)
npx supabase@latest functions deploy push-notify \
  --project-ref <prod-project-ref> --no-verify-jwt
npx supabase@latest secrets set PUSH_NOTIFY_SECRET=<secret> \
  --project-ref <prod-project-ref>
```

Supabase CLI v2 bundles without Docker. `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` are injected by the platform; `PUSH_NOTIFY_SECRET`
is the function secret set above (must equal the `private.app_config` row below).

## Request contract (server-to-server only)

```
POST /functions/v1/push-notify
x-push-secret: <PUSH_NOTIFY_SECRET>
Content-Type: application/json

{ "recipient_id": "<uuid>",
  "type": "newReviews" | "factVerifications" | "voteNotifications" | "systemUpdates",
  "title": "…", "body": "…", "data": { } }
```

Responses: `200 {sent,removed}` · `200 {skipped}` (pref-off / no-tokens) ·
`401` (bad secret) · `400` (bad payload).

## Wiring events → function

The per-event triggers live in `mobile/db/push_tokens.sql`'s companion
`mobile/db/push_triggers.sql` (APPLIED prod+test): `private.send_push()` +
AFTER triggers on `reviews` / `facts` / `review_votes` / `fact_votes`. They read
the function URL + secret from two `private.app_config` rows (superuser-free,
unlike `ALTER DATABASE SET`):

```sql
insert into private.app_config(key, value) values
  ('push_notify_url',    'https://<prod-project-ref>.functions.supabase.co/push-notify'),
  ('push_notify_secret', '<PUSH_NOTIFY_SECRET>')      -- must equal the function secret
on conflict (key) do update set value = excluded.value;
```

Set on prod 2026-07-17. Every trigger fn swallows all exceptions and `send_push`
no-ops when the config rows are absent, so a push failure can never block the
underlying write. Proven live: a `send_push` dispatch logged
`net._http_response.status_code = 200` from the deployed function.

## Infra still required for delivery (owner action)

- **EAS projectId:** DONE — `mobile/app.json → expo.extra.eas.projectId`.
- **Android:** Firebase project + `google-services.json` +
  `android.googleServicesFile` in `mobile/app.json`; FCM V1 key in EAS push creds.
- **iOS:** paid Apple Developer account; APNs is handled by EAS for Expo push.
- **A build** (dev-client / preview / store) on a **physical device** to mint a
  token — then a review/fact/vote fires a real push. Simulators never receive.
