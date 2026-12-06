/**
 * Service unit tests for DatabaseService moderation methods
 * (reportContent, blockUser, unblockUser, getBlockedUserIds).
 * Mocks only the Supabase client boundary.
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
  // session lookup used by the moderation methods
  mock.client.auth.getSession = jest.fn(() =>
    Promise.resolve({ data: { session: { user: { id: 'me' } } } })
  );
  mockContainer.client = mock.client;
  return mock;
}

describe('DatabaseService.reportContent', () => {
  it('inserts a content_reports row with reporter from the session', async () => {
    const { client, calls } = setupMock({ data: null, error: null });

    await DatabaseService.reportContent({
      contentType: 'review',
      contentId: 'r1',
      reason: 'spam',
      note: '  abusive  ',
    });

    expect(client.from).toHaveBeenCalledWith('content_reports');
    const insert = calls.find(([m]) => m === 'insert');
    expect(insert![1][0]).toEqual({
      reporter_id: 'me',
      content_type: 'review',
      content_id: 'r1',
      reason: 'spam',
      note: 'abusive',
    });
  });

  it('throws on insert error', async () => {
    setupMock({ data: null, error: { code: '23505' } });
    await expect(
      DatabaseService.reportContent({ contentType: 'fact', contentId: 'f1', reason: 'other' })
    ).rejects.toEqual({ code: '23505' });
  });
});

describe('DatabaseService.blockUser', () => {
  it('inserts a user_blocks row keyed to the session user', async () => {
    const { client, calls } = setupMock({ data: null, error: null });

    await DatabaseService.blockUser('them');

    expect(client.from).toHaveBeenCalledWith('user_blocks');
    const insert = calls.find(([m]) => m === 'insert');
    expect(insert![1][0]).toEqual({ blocker_id: 'me', blocked_id: 'them' });
  });
});

describe('DatabaseService.getBlockedUserIds', () => {
  it('returns the blocked ids for the current user', async () => {
    setupMock({ data: [{ blocked_id: 'a' }, { blocked_id: 'b' }], error: null });
    const ids = await DatabaseService.getBlockedUserIds();
    expect(ids).toEqual(['a', 'b']);
  });

  it('returns empty when not signed in', async () => {
    const mock = makeSupabaseMock({ data: null, error: null });
    mock.client.auth.getSession = jest.fn(() => Promise.resolve({ data: { session: null } }));
    mockContainer.client = mock.client;
    const ids = await DatabaseService.getBlockedUserIds();
    expect(ids).toEqual([]);
  });
});
