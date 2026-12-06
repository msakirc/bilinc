/**
 * Service unit tests for DatabaseService — business-owner response methods.
 * Covers: isListingOwner, submitReviewResponse, submitFactResponse, and the
 * owner-response embed flattening in getListingReviews / getListingFacts.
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

jest.mock('../dynamodb', () => ({
  getListing: jest.fn(),
  browseByCategory: jest.fn(),
  browseByCityCategory: jest.fn(),
  getRecentByType: jest.fn(),
  getBrandProducts: jest.fn(),
}));

jest.mock('../search', () => ({
  searchListings: jest.fn(),
  searchSuggestions: jest.fn(),
}));

import { DatabaseService } from '../database';

function setupMock(result: { data?: any; error?: any }) {
  const mock = makeSupabaseMock(result);
  mockContainer.client = mock.client;
  return mock;
}

function withSession(mock: ReturnType<typeof setupMock>, userId: string | null) {
  mock.client.auth.getSession = jest.fn(() =>
    Promise.resolve({ data: { session: userId ? { user: { id: userId } } : null } })
  );
}

// ---------------------------------------------------------------------------
// isListingOwner
// ---------------------------------------------------------------------------

describe('DatabaseService.isListingOwner', () => {
  it('calls the user_owns_listing RPC with the session user and listing id', async () => {
    const mock = setupMock({ data: true, error: null });
    withSession(mock, 'owner-1');

    const result = await DatabaseService.isListingOwner('listing-1');

    const rpcCall = mock.calls.find(c => c[0] === 'rpc');
    expect(rpcCall).toBeDefined();
    expect(rpcCall![1][0]).toBe('user_owns_listing');
    expect(rpcCall![1][1]).toEqual({ p_user_id: 'owner-1', p_listing_id: 'listing-1' });
    expect(result).toBe(true);
  });

  it('returns false when there is no session (does not hit the RPC)', async () => {
    const mock = setupMock({ data: true, error: null });
    withSession(mock, null);

    const result = await DatabaseService.isListingOwner('listing-1');

    expect(result).toBe(false);
    expect(mock.calls.find(c => c[0] === 'rpc')).toBeUndefined();
  });

  it('coerces a non-true RPC result to false', async () => {
    const mock = setupMock({ data: false, error: null });
    withSession(mock, 'owner-1');

    expect(await DatabaseService.isListingOwner('listing-1')).toBe(false);
  });

  it('throws on RPC error', async () => {
    const mock = setupMock({ data: null, error: { message: 'rpc failed' } });
    withSession(mock, 'owner-1');

    await expect(DatabaseService.isListingOwner('l1')).rejects.toMatchObject({ message: 'rpc failed' });
  });
});

// ---------------------------------------------------------------------------
// submitReviewResponse
// ---------------------------------------------------------------------------

describe('DatabaseService.submitReviewResponse', () => {
  it('upserts into review_responses on the review_id conflict target', async () => {
    const mock = setupMock({ data: { id: 'rr1' }, error: null });
    withSession(mock, 'owner-1');

    const result = await DatabaseService.submitReviewResponse({
      reviewId: 'rev-1',
      listingId: 'l1',
      content: '  Thanks for the feedback  ',
    });

    expect(mock.client.from).toHaveBeenCalledWith('review_responses');
    const upsertCall = mock.calls.find(c => c[0] === 'upsert');
    expect(upsertCall).toBeDefined();
    expect(upsertCall![1][0]).toMatchObject({
      review_id: 'rev-1',
      listing_id: 'l1',
      content: 'Thanks for the feedback', // trimmed
      user_id: 'owner-1',
    });
    expect(upsertCall![1][1]).toEqual({ onConflict: 'review_id' });
    expect(result).toMatchObject({ id: 'rr1' });
  });

  it('throws on RLS denial (non-owner)', async () => {
    const mock = setupMock({ data: null, error: { message: 'new row violates row-level security', code: '42501' } });
    withSession(mock, 'intruder');

    await expect(
      DatabaseService.submitReviewResponse({ reviewId: 'rev-1', listingId: 'l1', content: 'x' })
    ).rejects.toMatchObject({ code: '42501' });
  });
});

// ---------------------------------------------------------------------------
// submitFactResponse
// ---------------------------------------------------------------------------

describe('DatabaseService.submitFactResponse', () => {
  it('upserts into fact_responses on the fact_id conflict target', async () => {
    const mock = setupMock({ data: { id: 'fr1' }, error: null });
    withSession(mock, 'owner-1');

    const result = await DatabaseService.submitFactResponse({
      factId: 'fact-1',
      listingId: 'l1',
      content: 'We dispute this',
    });

    expect(mock.client.from).toHaveBeenCalledWith('fact_responses');
    const upsertCall = mock.calls.find(c => c[0] === 'upsert');
    expect(upsertCall![1][0]).toMatchObject({
      fact_id: 'fact-1',
      listing_id: 'l1',
      content: 'We dispute this',
      user_id: 'owner-1',
    });
    expect(upsertCall![1][1]).toEqual({ onConflict: 'fact_id' });
    expect(result).toMatchObject({ id: 'fr1' });
  });

  it('throws on Supabase error', async () => {
    const mock = setupMock({ data: null, error: { message: 'fact response failed' } });
    withSession(mock, 'owner-1');

    await expect(
      DatabaseService.submitFactResponse({ factId: 'f1', listingId: 'l1', content: 'x' })
    ).rejects.toMatchObject({ message: 'fact response failed' });
  });
});

// ---------------------------------------------------------------------------
// owner-response embed flattening
// ---------------------------------------------------------------------------

describe('getListingReviews owner-response flattening', () => {
  it('flattens an embedded review_responses object to ownerResponse + ownerResponseId', async () => {
    setupMock({
      data: [{
        id: 'r1', listing_id: 'l1', rating: 4, content: 'Good',
        owner_response: { id: 'rr1', content: 'Thank you', user_id: 'owner-1' },
      }],
      error: null,
    });

    const result = await DatabaseService.getListingReviews('l1');

    expect(result[0].ownerResponse).toBe('Thank you');
    expect(result[0].ownerResponseId).toBe('rr1');
    expect(result[0].owner_response).toBeUndefined();
  });

  it('leaves ownerResponse null when no response is embedded', async () => {
    setupMock({ data: [{ id: 'r1', content: 'Good', owner_response: null }], error: null });

    const result = await DatabaseService.getListingReviews('l1');
    expect(result[0].ownerResponse).toBeNull();
  });
});

describe('getListingFacts owner-response flattening', () => {
  it('flattens an embedded fact_responses array to ownerResponse + ownerResponseId', async () => {
    setupMock({
      data: [{
        id: 'f1', listing_id: 'l1', statement: 'Claim', is_flagged: false,
        owner_response: [{ id: 'fr1', content: 'Our side', user_id: 'owner-1' }],
      }],
      error: null,
    });

    const result = await DatabaseService.getListingFacts('l1');

    expect(result[0].ownerResponse).toBe('Our side');
    expect(result[0].ownerResponseId).toBe('fr1');
    expect(result[0].owner_response).toBeUndefined();
  });
});
