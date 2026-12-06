/**
 * Service unit tests for DatabaseService.getTrendingListings.
 *
 * Trending is a Supabase-aggregated top-N: an RPC (get_trending_listings)
 * ranks listing ids by recent engagement, then the card data is hydrated from
 * the DynamoDB serving projection (batchGetCards). On empty RPC / RPC error we
 * fall back to the recently-added-with-reviews cold-start heuristic
 * (getRecentByType).
 *
 * Assertions:
 *   (a) RPC called with the right name + window params
 *   (b) hydrated cards follow the RPC score order (not BatchGetItem order)
 *   (c) ids the catalog can't hydrate are dropped
 *   (d) empty RPC result → cold-start fallback
 *   (e) RPC error → cold-start fallback (never throws)
 */

import { makeSupabaseMock } from '../../../test/mocks/supabase';

const mockContainer = { client: null as any };

jest.mock('../supabase', () => ({
  supabase: new Proxy(
    {},
    {
      get(_target, prop) {
        return (mockContainer.client as any)[prop];
      },
    }
  ),
}));

const mockBatchGetCards = jest.fn();
const mockGetRecentByType = jest.fn();

jest.mock('../dynamodb', () => ({
  getListing: jest.fn(),
  browseByCategory: jest.fn(),
  browseByCityCategory: jest.fn(),
  getRecentByType: (...args: any[]) => mockGetRecentByType(...args),
  getBrandProducts: jest.fn(),
  batchGetCards: (...args: any[]) => mockBatchGetCards(...args),
}));

jest.mock('../search', () => ({
  searchListings: jest.fn(),
  searchSuggestions: jest.fn(),
  searchNearby: jest.fn(),
}));

import { DatabaseService } from '../database';

function setupMock(result: { data?: any; error?: any }) {
  const mock = makeSupabaseMock(result);
  mockContainer.client = mock.client;
  return mock;
}

const aCard = (id: string, overrides: any = {}): any => ({
  id,
  name: `Card ${id}`,
  slug: `card-${id}`,
  entityType: 'business',
  cityCode: '34',
  rating: 4.2,
  totalReviews: 9,
  photos: [{ url: `http://x/${id}.jpg`, primary: true }],
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
});

test('ranks via RPC then hydrates cards in RPC score order', async () => {
  const mock = setupMock({
    data: [
      { listing_id: 'b1', score: 30 },
      { listing_id: 'b2', score: 20 },
      { listing_id: 'b3', score: 10 },
    ],
    error: null,
  });
  // BatchGetItem does NOT preserve order — return shuffled.
  mockBatchGetCards.mockResolvedValue([aCard('b3'), aCard('b1'), aCard('b2')]);

  const result = await DatabaseService.getTrendingListings(3);

  // (a) correct RPC + window params
  const rpcCall = mock.calls.find((c) => c[0] === 'rpc');
  expect(rpcCall![1][0]).toBe('get_trending_listings');
  expect(rpcCall![1][1]).toEqual({ p_limit: 3, p_days: 30 });

  // hydrates exactly the ranked ids
  expect(mockBatchGetCards).toHaveBeenCalledWith(['b1', 'b2', 'b3']);

  // (b) output follows RPC score order, mapped to legacy snake_case
  expect(result.map((r: any) => r.id)).toEqual(['b1', 'b2', 'b3']);
  expect(result[0]).toMatchObject({
    id: 'b1',
    name: 'Card b1',
    average_rating: 4.2,
    total_reviews: 9,
    photo_url: 'http://x/b1.jpg',
  });

  expect(mockGetRecentByType).not.toHaveBeenCalled();
});

test('drops ranked ids the catalog cannot hydrate', async () => {
  setupMock({
    data: [
      { listing_id: 'b1', score: 30 },
      { listing_id: 'gone', score: 20 },
      { listing_id: 'b2', score: 10 },
    ],
    error: null,
  });
  // 'gone' has no serving item — BatchGetItem omits it.
  mockBatchGetCards.mockResolvedValue([aCard('b1'), aCard('b2')]);

  const result = await DatabaseService.getTrendingListings(3);

  expect(result.map((r: any) => r.id)).toEqual(['b1', 'b2']);
  expect(mockGetRecentByType).not.toHaveBeenCalled();
});

test('falls back to recent-with-reviews when RPC returns empty', async () => {
  setupMock({ data: [], error: null });
  mockGetRecentByType.mockResolvedValue([
    aCard('r1', { totalReviews: 5 }),
    aCard('r2', { totalReviews: 0 }), // filtered out (no reviews)
    aCard('r3', { totalReviews: 12 }),
  ]);

  const result = await DatabaseService.getTrendingListings(5);

  expect(mockGetRecentByType).toHaveBeenCalledWith('business', 15);
  expect(mockBatchGetCards).not.toHaveBeenCalled();
  // sorted by totalReviews desc, zero-review dropped
  expect(result.map((r: any) => r.id)).toEqual(['r3', 'r1']);
});

test('falls back when the RPC ranks ids but card hydration throws', async () => {
  setupMock({
    data: [{ listing_id: 'b1', score: 30 }],
    error: null,
  });
  mockBatchGetCards.mockRejectedValue(new Error('DynamoDB BatchGetItem 500'));
  mockGetRecentByType.mockResolvedValue([aCard('r1', { totalReviews: 4 })]);

  const result = await DatabaseService.getTrendingListings(5);

  expect(mockBatchGetCards).toHaveBeenCalled();
  expect(mockGetRecentByType).toHaveBeenCalledWith('business', 15);
  expect(result.map((r: any) => r.id)).toEqual(['r1']);
});

test('falls back to cold-start heuristic when RPC errors (never throws)', async () => {
  setupMock({ data: null, error: { message: 'boom' } });
  mockGetRecentByType.mockResolvedValue([aCard('r1', { totalReviews: 3 })]);

  const result = await DatabaseService.getTrendingListings(5);

  expect(mockGetRecentByType).toHaveBeenCalledWith('business', 15);
  expect(result.map((r: any) => r.id)).toEqual(['r1']);
});

test('degrades to [] when BOTH the RPC and the cold-start fallback fail', async () => {
  setupMock({ data: null, error: { message: 'boom' } });
  mockGetRecentByType.mockRejectedValue(new Error('DynamoDB down'));

  // Self-guaranteeing: never throws, even when the fallback itself fails.
  await expect(DatabaseService.getTrendingListings(5)).resolves.toEqual([]);
});
