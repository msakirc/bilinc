import { makeSupabaseMock } from '../../../test/mocks/supabase';

const mockContainer = { client: null as any };
jest.mock('../supabase', () => ({
  supabase: new Proxy({}, { get: (_t, p) => (mockContainer.client as any)[p] }),
}));
// Keep dynamodb/search from opening real connections (mirrors database.facts.test.ts).
jest.mock('../dynamodb', () => ({
  getListing: jest.fn(), browseByCategory: jest.fn(), browseByCityCategory: jest.fn(),
  getRecentByType: jest.fn(), getBrandProducts: jest.fn(),
}));
jest.mock('../search', () => ({ searchListings: jest.fn(), searchSuggestions: jest.fn() }));

import { DatabaseService } from '../database';

function setupMock(result: { data?: any; error?: any }) {
  const m = makeSupabaseMock(result);
  mockContainer.client = m.client;
  return m;
}

test('getAncestorFacts queries .in(listing_id, ancestorIds) and tier-annotates by listing_id', async () => {
  const { client, calls } = setupMock({
    data: [
      { id: 'f1', listing_id: 'demirce', statement: 'labor', category: 'labor', is_flagged: false },
      { id: 'f2', listing_id: 'guc', statement: 'enviro', category: 'environmental', is_flagged: false },
    ],
    error: null,
  });

  const ancestors = [
    { listingId: 'demirce', name: 'Demirçe', orgKind: 'company' },
    { listingId: 'guc', name: 'Güç Holding', orgKind: 'holding' },
  ];
  const facts = await DatabaseService.getAncestorFacts(ancestors, 10);

  expect(client.from).toHaveBeenCalledWith('facts');
  expect(calls.find((c) => c[0] === 'in')![1]).toEqual(['listing_id', ['demirce', 'guc']]);
  expect(calls.find((c) => c[0] === 'eq')![1]).toEqual(['is_flagged', false]);
  expect(facts.find((f: any) => f.id === 'f1')).toMatchObject({ sourceTier: 'company', sourceName: 'Demirçe' });
  expect(facts.find((f: any) => f.id === 'f2')).toMatchObject({ sourceTier: 'holding', sourceName: 'Güç Holding' });
});

test('getAncestorFacts short-circuits to [] for the common no-ancestor case', async () => {
  const { client } = setupMock({ data: [], error: null });
  const facts = await DatabaseService.getAncestorFacts([], 10);
  expect(facts).toEqual([]);
  expect(client.from).not.toHaveBeenCalled();
});

test('REVIEW ISOLATION: getListingReviews only ever filters by the child listing_id', async () => {
  const { calls } = setupMock({ data: [], error: null });
  await DatabaseService.getListingReviews('child-123', 5);
  const eqListing = calls.find((c) => c[0] === 'eq' && c[1][0] === 'listing_id');
  expect(eqListing![1]).toEqual(['listing_id', 'child-123']);
  expect(calls.find((c) => c[0] === 'in')).toBeUndefined();
});
