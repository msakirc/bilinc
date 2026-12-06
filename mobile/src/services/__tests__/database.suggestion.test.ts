/**
 * Service unit tests for DatabaseService.submitListingSuggestion
 * (the "report a missing business/product/brand" insert).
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
  mock.client.auth.getSession = jest.fn(() =>
    Promise.resolve({ data: { session: { user: { id: 'me' } } } })
  );
  mockContainer.client = mock.client;
  return mock;
}

describe('DatabaseService.submitListingSuggestion', () => {
  it('inserts a listing_suggestions row keyed to the session user, trimming text', async () => {
    const { client, calls } = setupMock({ data: null, error: null });

    await DatabaseService.submitListingSuggestion({
      name: '  Acme Bakery  ',
      entityType: 'business',
      cityCode: '34',
      categoryHint: '  Bakery  ',
      note: '  https://acme.example  ',
    });

    expect(client.from).toHaveBeenCalledWith('listing_suggestions');
    const insert = calls.find(([m]) => m === 'insert');
    expect(insert![1][0]).toEqual({
      suggested_by: 'me',
      name: 'Acme Bakery',
      entity_type: 'business',
      city_code: '34',
      category_hint: 'Bakery',
      note: 'https://acme.example',
    });
  });

  it('nulls a blank city and omitted optional fields', async () => {
    const { calls } = setupMock({ data: null, error: null });

    await DatabaseService.submitListingSuggestion({
      name: 'Globex',
      entityType: 'brand',
      cityCode: '',
    });

    const insert = calls.find(([m]) => m === 'insert');
    expect(insert![1][0]).toMatchObject({
      entity_type: 'brand',
      city_code: null,
      category_hint: null,
      note: null,
    });
  });

  it('throws on insert error', async () => {
    setupMock({ data: null, error: { code: '42501' } });
    await expect(
      DatabaseService.submitListingSuggestion({ name: 'X', entityType: 'product' })
    ).rejects.toEqual({ code: '42501' });
  });
});
