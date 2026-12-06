/**
 * Service unit tests for DatabaseService.deleteAccount.
 * Mocks only the Supabase client boundary; the DatabaseService code is real.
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
  mockContainer.client = mock.client;
  return mock;
}

describe('DatabaseService.deleteAccount', () => {
  it('invokes the delete_account RPC (no spoofable parameter)', async () => {
    const { calls } = setupMock({ data: null, error: null });

    await DatabaseService.deleteAccount();

    const rpcCall = calls.find(([m]) => m === 'rpc');
    expect(rpcCall).toBeDefined();
    expect(rpcCall![1][0]).toBe('delete_account');
    // The target is derived server-side from auth.uid(); the client passes no user id.
    expect(rpcCall![1][1]).toBeUndefined();
  });

  it('throws when the RPC returns an error', async () => {
    setupMock({ data: null, error: { message: 'not authenticated' } });

    await expect(DatabaseService.deleteAccount()).rejects.toEqual({
      message: 'not authenticated',
    });
  });
});
