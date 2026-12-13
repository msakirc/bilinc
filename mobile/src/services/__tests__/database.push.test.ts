/**
 * Service unit tests for DatabaseService push-notification methods
 * (registerPushToken, removePushToken, getNotificationPrefs, saveNotificationPrefs).
 * Mocks only the Supabase client boundary, mirroring database.moderation.test.ts.
 */

import { makeSupabaseMock } from '../../../test/mocks/supabase';

const mockContainer = { client: null as any };

jest.mock('../supabase', () => ({
  supabase: new Proxy({}, {
    get(_target, prop) {
      return (mockContainer.client as any)[prop];
    },
  }),
}));

jest.mock('../dynamodb', () => ({}));
jest.mock('../search', () => ({}));

import { DatabaseService } from '../database';

function setupMock(result: { data?: any; error?: any }) {
  const mock = makeSupabaseMock(result);
  mock.client.auth.getSession = jest.fn(() =>
    Promise.resolve({ data: { session: { user: { id: 'me' } } } })
  );
  mockContainer.client = mock.client;
  return mock;
}

describe('DatabaseService.registerPushToken', () => {
  it('upserts the token keyed to the session user, deduped on token', async () => {
    const { client, calls } = setupMock({ data: null, error: null });

    await DatabaseService.registerPushToken('ExpoPushToken[x]', 'android');

    expect(client.from).toHaveBeenCalledWith('user_push_tokens');
    const upsert = calls.find(([m]) => m === 'upsert');
    expect(upsert![1][0]).toEqual({
      user_id: 'me',
      token: 'ExpoPushToken[x]',
      platform: 'android',
    });
    expect(upsert![1][1]).toEqual({ onConflict: 'token' });
  });

  it('throws on upsert error', async () => {
    setupMock({ data: null, error: { code: '23503' } });
    await expect(
      DatabaseService.registerPushToken('t', 'ios')
    ).rejects.toEqual({ code: '23503' });
  });

  it('does nothing when there is no session', async () => {
    const mock = makeSupabaseMock({ data: null, error: null });
    mock.client.auth.getSession = jest.fn(() => Promise.resolve({ data: { session: null } }));
    mockContainer.client = mock.client;

    await DatabaseService.registerPushToken('t', 'ios');

    expect(mock.client.from).not.toHaveBeenCalled();
  });
});

describe('DatabaseService.removePushToken', () => {
  it('deletes the row for this token and session user', async () => {
    const { client, calls } = setupMock({ data: null, error: null });

    await DatabaseService.removePushToken('ExpoPushToken[x]');

    expect(client.from).toHaveBeenCalledWith('user_push_tokens');
    expect(calls.some(([m]) => m === 'delete')).toBe(true);
    const eqs = calls.filter(([m]) => m === 'eq').map(([, a]) => a);
    expect(eqs).toContainEqual(['token', 'ExpoPushToken[x]']);
    expect(eqs).toContainEqual(['user_id', 'me']);
  });
});

describe('DatabaseService.getNotificationPrefs', () => {
  it('maps the snake_case row to camelCase prefs', async () => {
    setupMock({
      data: {
        new_reviews: true,
        fact_verifications: false,
        vote_notifications: true,
        system_updates: false,
      },
      error: null,
    });

    const prefs = await DatabaseService.getNotificationPrefs();

    expect(prefs).toEqual({
      newReviews: true,
      factVerifications: false,
      voteNotifications: true,
      systemUpdates: false,
    });
  });

  it('returns all-on defaults when no prefs row exists', async () => {
    setupMock({ data: null, error: { code: 'PGRST116' } });

    const prefs = await DatabaseService.getNotificationPrefs();

    expect(prefs).toEqual({
      newReviews: true,
      factVerifications: true,
      voteNotifications: true,
      systemUpdates: true,
    });
  });

  it('returns defaults when not signed in', async () => {
    const mock = makeSupabaseMock({ data: null, error: null });
    mock.client.auth.getSession = jest.fn(() => Promise.resolve({ data: { session: null } }));
    mockContainer.client = mock.client;

    const prefs = await DatabaseService.getNotificationPrefs();

    expect(prefs.newReviews).toBe(true);
    expect(mock.client.from).not.toHaveBeenCalled();
  });
});

describe('DatabaseService.saveNotificationPrefs', () => {
  it('upserts the prefs as snake_case keyed to the session user', async () => {
    const { client, calls } = setupMock({ data: null, error: null });

    await DatabaseService.saveNotificationPrefs({
      newReviews: false,
      factVerifications: true,
      voteNotifications: false,
      systemUpdates: true,
    });

    expect(client.from).toHaveBeenCalledWith('user_notification_prefs');
    const upsert = calls.find(([m]) => m === 'upsert');
    expect(upsert![1][0]).toEqual({
      user_id: 'me',
      new_reviews: false,
      fact_verifications: true,
      vote_notifications: false,
      system_updates: true,
    });
    expect(upsert![1][1]).toEqual({ onConflict: 'user_id' });
  });

  it('throws on upsert error', async () => {
    setupMock({ data: null, error: { code: '23514' } });
    await expect(
      DatabaseService.saveNotificationPrefs({
        newReviews: true,
        factVerifications: true,
        voteNotifications: true,
        systemUpdates: true,
      })
    ).rejects.toEqual({ code: '23514' });
  });
});
