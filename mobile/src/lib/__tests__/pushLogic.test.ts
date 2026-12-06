/**
 * Unit tests for the framework-free Expo-push logic shared by the
 * `push-notify` Supabase Edge Function.
 *
 * The module lives in the Edge Function dir (so it deploys as one unit with the
 * Deno handler) but imports nothing Deno-specific, so jest can exercise it.
 * Path escapes rootDir on purpose; babel-jest still transforms it (only
 * node_modules is transform-ignored).
 */
import {
  PREF_COLUMN,
  prefAllows,
  buildExpoMessages,
  chunk,
  tokensToRemove,
  sendExpoPush,
  EXPO_PUSH_URL,
  type ExpoTicket,
  type ExpoMessage,
} from '../../../../supabase/functions/push-notify/logic';

describe('prefAllows', () => {
  it('defaults to true when prefs are null (no prefs row = everything on)', () => {
    expect(prefAllows(null, 'newReviews')).toBe(true);
    expect(prefAllows(undefined, 'systemUpdates')).toBe(true);
  });

  it('returns false when the mapped column is explicitly false', () => {
    const prefs = {
      new_reviews: false,
      fact_verifications: true,
      vote_notifications: true,
      system_updates: true,
    };
    expect(prefAllows(prefs, 'newReviews')).toBe(false);
    expect(prefAllows(prefs, 'factVerifications')).toBe(true);
  });

  it('maps each event type to its snake_case column', () => {
    expect(PREF_COLUMN).toEqual({
      newReviews: 'new_reviews',
      factVerifications: 'fact_verifications',
      voteNotifications: 'vote_notifications',
      systemUpdates: 'system_updates',
    });
  });
});

describe('chunk', () => {
  it('splits an array into chunks no larger than size', () => {
    const arr = Array.from({ length: 250 }, (_, i) => i);
    const chunks = chunk(arr, 100);
    expect(chunks.map(c => c.length)).toEqual([100, 100, 50]);
  });

  it('returns an empty array for empty input', () => {
    expect(chunk([], 100)).toEqual([]);
  });
});

describe('buildExpoMessages', () => {
  it('builds one message per token carrying the event payload', () => {
    const msgs = buildExpoMessages(['ExpoPushToken[a]', 'ExpoPushToken[b]'], {
      type: 'newReviews',
      title: 'Yeni değerlendirme',
      body: 'İşletmenize yeni bir değerlendirme geldi',
      data: { listingId: 'l1' },
    });
    expect(msgs).toEqual([
      {
        to: 'ExpoPushToken[a]',
        title: 'Yeni değerlendirme',
        body: 'İşletmenize yeni bir değerlendirme geldi',
        data: { listingId: 'l1' },
        sound: 'default',
      },
      {
        to: 'ExpoPushToken[b]',
        title: 'Yeni değerlendirme',
        body: 'İşletmenize yeni bir değerlendirme geldi',
        data: { listingId: 'l1' },
        sound: 'default',
      },
    ]);
  });

  it('defaults data to an empty object when omitted', () => {
    const msgs = buildExpoMessages(['t'], { type: 'systemUpdates', title: 'x', body: 'y' });
    expect(msgs[0].data).toEqual({});
  });

  it('returns an empty array when there are no tokens', () => {
    expect(buildExpoMessages([], { type: 'newReviews', title: 'x', body: 'y' })).toEqual([]);
  });
});

describe('tokensToRemove', () => {
  it('extracts tokens whose ticket is a DeviceNotRegistered error', () => {
    const tokens = ['a', 'b', 'c'];
    const tickets: ExpoTicket[] = [
      { status: 'ok', id: '1' },
      { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
      { status: 'error', message: 'big', details: { error: 'MessageTooBig' } },
    ];
    expect(tokensToRemove(tickets, tokens)).toEqual(['b']);
  });

  it('returns an empty array when all tickets are ok', () => {
    const tickets: ExpoTicket[] = [{ status: 'ok' }];
    expect(tokensToRemove(tickets, ['a'])).toEqual([]);
  });

  it('dedupes a token that failed across multiple chunks', () => {
    const tokens = ['a', 'a'];
    const tickets: ExpoTicket[] = [
      { status: 'error', details: { error: 'DeviceNotRegistered' } },
      { status: 'error', details: { error: 'DeviceNotRegistered' } },
    ];
    expect(tokensToRemove(tickets, tokens)).toEqual(['a']);
  });
});

describe('sendExpoPush', () => {
  it('POSTs messages to the Expo push API and returns the tickets', async () => {
    const fakeFetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ data: [{ status: 'ok', id: '1' }] }),
    })) as any;

    const messages: ExpoMessage[] = [
      { to: 't', title: 'a', body: 'b', data: {}, sound: 'default' },
    ];
    const tickets = await sendExpoPush(messages, fakeFetch);

    expect(fakeFetch).toHaveBeenCalledTimes(1);
    const [url, init] = fakeFetch.mock.calls[0];
    expect(url).toBe(EXPO_PUSH_URL);
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual(messages);
    expect(tickets).toEqual([{ status: 'ok', id: '1' }]);
  });

  it('does not call fetch and returns [] when there are no messages', async () => {
    const fakeFetch = jest.fn() as any;
    const tickets = await sendExpoPush([], fakeFetch);
    expect(fakeFetch).not.toHaveBeenCalled();
    expect(tickets).toEqual([]);
  });

  it('returns [] on an Expo non-2xx response instead of throwing', async () => {
    const fakeFetch = jest.fn(async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error('unexpected HTML error body');
      },
    })) as any;

    const messages: ExpoMessage[] = [
      { to: 't', title: 'a', body: 'b', data: {}, sound: 'default' },
    ];
    await expect(sendExpoPush(messages, fakeFetch)).resolves.toEqual([]);
  });
});
