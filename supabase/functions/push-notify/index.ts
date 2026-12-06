// Supabase Edge Function: push-notify
//
// Delivers one push notification event to a recipient's registered devices,
// honouring their notification preferences and pruning dead tokens.
//
// Thin Deno glue over the jest-tested pure logic in ./logic.ts — all the message
// building, pref gating, chunking and receipt handling lives there.
//
// INVOCATION (server-to-server only; never from an app client):
//   POST /functions/v1/push-notify
//   Header  x-push-secret: <PUSH_NOTIFY_SECRET>
//   Body    { recipient_id, type, title, body, data? }
//     type ∈ newReviews | factVerifications | voteNotifications | systemUpdates
//
// Wire it to domain events with a Supabase Database Webhook (pg_net) or a
// trigger that calls net.http_post(...) with the secret header. See README.md.
//
// Deploy:  supabase functions deploy push-notify
// Secrets: supabase secrets set PUSH_NOTIFY_SECRET=... (SUPABASE_URL /
//          SUPABASE_SERVICE_ROLE_KEY are injected automatically by the platform)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  buildExpoMessages,
  chunk,
  prefAllows,
  sendExpoPush,
  tokensToRemove,
  type ExpoTicket,
  type NotificationType,
} from './logic.ts';

// deno-lint-ignore no-explicit-any
declare const Deno: any;

const EXPO_CHUNK = 100; // Expo caps a push batch at 100 messages.

const VALID_TYPES: NotificationType[] = [
  'newReviews',
  'factVerifications',
  'voteNotifications',
  'systemUpdates',
];

interface PushRequest {
  recipient_id: string;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// Constant-time string compare for the shared secret so a match can't be
// recovered byte-by-byte via response timing. (Length is not hidden — fine for
// a fixed-length server-to-server secret.)
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return json(405, { error: 'method-not-allowed' });

  // Shared-secret gate: this function must only be reachable by our own backend.
  const secret = Deno.env.get('PUSH_NOTIFY_SECRET');
  const provided = req.headers.get('x-push-secret');
  if (!secret || !provided || !timingSafeEqual(provided, secret)) {
    return json(401, { error: 'unauthorized' });
  }

  let payload: PushRequest;
  try {
    payload = await req.json();
  } catch {
    return json(400, { error: 'invalid-json' });
  }

  const { recipient_id, type, title, body, data } = payload ?? {};
  if (!recipient_id || !title || !body || !VALID_TYPES.includes(type)) {
    return json(400, { error: 'missing-or-invalid-fields' });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // 1. Respect the recipient's preference for this event type (fail open).
  const { data: prefs } = await supabase
    .from('user_notification_prefs')
    .select('new_reviews, fact_verifications, vote_notifications, system_updates')
    .eq('user_id', recipient_id)
    .maybeSingle();

  if (!prefAllows(prefs, type)) {
    return json(200, { skipped: 'pref-off' });
  }

  // 2. Gather the recipient's device tokens.
  const { data: rows, error: tokenErr } = await supabase
    .from('user_push_tokens')
    .select('token')
    .eq('user_id', recipient_id);

  if (tokenErr) return json(500, { error: 'token-lookup-failed' });

  const tokens: string[] = (rows ?? []).map((r: { token: string }) => r.token);
  if (tokens.length === 0) return json(200, { skipped: 'no-tokens' });

  // 3. Send in ≤100-message batches, aligning tickets back to their tokens.
  const messages = buildExpoMessages(tokens, { type, title, body, data });
  const tokenChunks = chunk(tokens, EXPO_CHUNK);
  const messageChunks = chunk(messages, EXPO_CHUNK);

  const allTickets: ExpoTicket[] = [];
  const allTokens: string[] = [];
  for (let i = 0; i < messageChunks.length; i++) {
    const tickets = await sendExpoPush(messageChunks[i], fetch);
    allTickets.push(...tickets);
    allTokens.push(...tokenChunks[i]);
  }

  // 4. Prune tokens Expo reports as permanently dead (app uninstalled etc).
  const dead = tokensToRemove(allTickets, allTokens);
  if (dead.length > 0) {
    await supabase.from('user_push_tokens').delete().in('token', dead);
  }

  return json(200, { sent: tokens.length, removed: dead.length });
});
