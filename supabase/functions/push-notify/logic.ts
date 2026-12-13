// Framework-free Expo-push logic for the `push-notify` Edge Function.
//
// Deliberately imports nothing Deno- or Node-specific so it can be exercised by
// the mobile jest suite (see mobile/src/lib/__tests__/pushLogic.test.ts) AND
// bundled by `supabase functions deploy` alongside the Deno handler in index.ts.
// The only ambient dependency is `fetch`, which is injected so tests stay offline.

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

// The four notification categories the user can toggle. Must match the client
// pref keys (mobile/app/settings/notifications.tsx) and the DB columns.
export type NotificationType =
  | 'newReviews'
  | 'factVerifications'
  | 'voteNotifications'
  | 'systemUpdates';

// Snake_case columns on public.user_notification_prefs.
export const PREF_COLUMN: Record<NotificationType, string> = {
  newReviews: 'new_reviews',
  factVerifications: 'fact_verifications',
  voteNotifications: 'vote_notifications',
  systemUpdates: 'system_updates',
};

export interface NotificationPrefs {
  new_reviews?: boolean;
  fact_verifications?: boolean;
  vote_notifications?: boolean;
  system_updates?: boolean;
}

export interface PushEvent {
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  sound: 'default';
}

export interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

// Fail OPEN: a recipient with no prefs row (null) has everything enabled — the
// DB default is all-on, and absence of a row must not silently drop delivery.
export function prefAllows(
  prefs: NotificationPrefs | null | undefined,
  type: NotificationType,
): boolean {
  if (!prefs) return true;
  const value = prefs[PREF_COLUMN[type] as keyof NotificationPrefs];
  // Only an explicit `false` opts out; undefined/missing stays on.
  return value !== false;
}

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

export function buildExpoMessages(tokens: string[], event: PushEvent): ExpoMessage[] {
  return tokens.map(token => ({
    to: token,
    title: event.title,
    body: event.body,
    data: event.data ?? {},
    sound: 'default',
  }));
}

// Expo returns a ticket per message, in order. A `DeviceNotRegistered` ticket
// means the token is dead (app uninstalled / notifications revoked) and must be
// pruned so we stop sending to it. Deduped because a token can recur across chunks.
export function tokensToRemove(tickets: ExpoTicket[], tokens: string[]): string[] {
  const dead = new Set<string>();
  tickets.forEach((ticket, i) => {
    if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
      const token = tokens[i];
      if (token) dead.add(token);
    }
  });
  return [...dead];
}

export async function sendExpoPush(
  messages: ExpoMessage[],
  fetchImpl: typeof fetch,
): Promise<ExpoTicket[]> {
  if (messages.length === 0) return [];
  const res = await fetchImpl(EXPO_PUSH_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Accept-Encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(messages),
  });
  // Expo 5xx/4xx bodies may be HTML, not JSON — don't throw (that would 500 the
  // whole batch and skip dead-token pruning). Treat a non-2xx as "no tickets".
  if (!res.ok) return [];
  const json = (await res.json()) as { data?: ExpoTicket[] };
  return json.data ?? [];
}
