/**
 * Service unit tests for DatabaseService — review-related methods.
 * Covers: submitReview, deleteReview, getListingReviews, getUserReviews, getUserFacts.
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

// ---------------------------------------------------------------------------
// submitReview
// ---------------------------------------------------------------------------

describe('DatabaseService.submitReview', () => {
  it('inserts into "reviews" table with listing_id, rating, and content', async () => {
    const { client, calls } = setupMock({
      data: { id: 'r1', listing_id: 'l1', rating: 4, content: 'Great place' },
      error: null,
    });

    const result = await DatabaseService.submitReview({
      listingId: 'l1',
      rating: 4,
      content: 'Great place',
    });

    expect(client.from).toHaveBeenCalledWith('reviews');
    const insertCall = calls.find(c => c[0] === 'insert');
    expect(insertCall).toBeDefined();
    expect(insertCall![1][0]).toMatchObject({
      listing_id: 'l1',
      rating: 4,
      content: 'Great place',
    });
    expect(result).toMatchObject({ id: 'r1' });
  });

  it('includes optional title in insert when provided', async () => {
    const { calls } = setupMock({ data: { id: 'r2' }, error: null });

    await DatabaseService.submitReview({
      listingId: 'l1',
      rating: 5,
      title: 'Amazing!',
      content: 'Loved it',
    });

    const insertCall = calls.find(c => c[0] === 'insert');
    expect(insertCall![1][0].title).toBe('Amazing!');
  });

  it('sends title as undefined when not provided', async () => {
    const { calls } = setupMock({ data: { id: 'r3' }, error: null });

    await DatabaseService.submitReview({
      listingId: 'l1',
      rating: 3,
      content: 'Okay',
    });

    const insertCall = calls.find(c => c[0] === 'insert');
    // title key should either be absent or undefined — not a hardcoded string
    expect(insertCall![1][0].title).toBeUndefined();
  });

  it('throws on Supabase error (e.g. duplicate review from same user)', async () => {
    setupMock({ data: null, error: { message: 'unique constraint violation', code: '23505' } });

    await expect(
      DatabaseService.submitReview({ listingId: 'l1', rating: 4, content: 'Again' })
    ).rejects.toMatchObject({ message: 'unique constraint violation' });
  });

  it('throws on RLS denial', async () => {
    setupMock({ data: null, error: { message: 'new row violates row-level security', code: '42501' } });

    await expect(
      DatabaseService.submitReview({ listingId: 'l1', rating: 1, content: 'Bad' })
    ).rejects.toMatchObject({ message: 'new row violates row-level security' });
  });
});

// ---------------------------------------------------------------------------
// deleteReview
// ---------------------------------------------------------------------------

describe('DatabaseService.deleteReview', () => {
  it('deletes from "reviews" table with the given review id', async () => {
    const { client, calls } = setupMock({ data: null, error: null });

    await DatabaseService.deleteReview('review-42');

    // First looks up the review's photos to clean their storage objects, then
    // deletes the review row.
    expect(client.from).toHaveBeenCalledWith('review_photos');
    expect(client.from).toHaveBeenCalledWith('reviews');
    const deleteCall = calls.find(c => c[0] === 'delete');
    expect(deleteCall).toBeDefined();
    // Target the delete's own eq (getReviewPhotos also calls eq on review_id).
    const eqCall = calls.find(c => c[0] === 'eq' && c[1][0] === 'id');
    expect(eqCall![1]).toEqual(['id', 'review-42']);
  });

  it('removes the review photos from storage before deleting the review', async () => {
    // getReviewPhotos + the delete both read this canned result.
    const { calls } = setupMock({
      data: [
        { id: 'p1', url: 'https://x.supabase.co/storage/v1/object/public/review-photos/reviews/r1/a.jpg' },
        { id: 'p2', url: 'https://x.supabase.co/storage/v1/object/public/review-photos/reviews/r1/b.jpg' },
      ],
      error: null,
    });

    await DatabaseService.deleteReview('r1');

    const rm = calls.find((c) => c[0] === 'storage.remove');
    expect(rm).toBeDefined();
    expect(rm![1][0]).toEqual(['reviews/r1/a.jpg', 'reviews/r1/b.jpg']);
    // and the review row is still deleted afterwards
    expect(calls.find((c) => c[0] === 'delete')).toBeDefined();
  });

  it('still deletes the review even if photo storage cleanup throws', async () => {
    // A photo exists (so the storage path is reached), but storage.from blows up.
    const { client, calls } = setupMock({
      data: [{ id: 'p1', url: 'https://x.supabase.co/storage/v1/object/public/review-photos/reviews/r1/a.jpg' }],
      error: null,
    });
    (client.storage.from as jest.Mock).mockImplementationOnce(() => {
      throw new Error('storage unreachable');
    });

    // The cleanup failure is swallowed; the review row is still deleted.
    await expect(DatabaseService.deleteReview('r1')).resolves.toBeUndefined();
    expect(calls.find((c) => c[0] === 'delete')).toBeDefined();
  });

  it('throws on Supabase error', async () => {
    setupMock({ data: null, error: { message: 'cannot delete another user review' } });

    await expect(DatabaseService.deleteReview('r1')).rejects.toMatchObject({
      message: 'cannot delete another user review',
    });
  });

  it('resolves without a return value on success', async () => {
    setupMock({ data: null, error: null });
    const result = await DatabaseService.deleteReview('r1');
    expect(result).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// updateReview
// ---------------------------------------------------------------------------

describe('DatabaseService.updateReview', () => {
  it('updates "reviews" with rating/content/title and filters by id', async () => {
    const { client, calls } = setupMock({ data: { id: 'r1', rating: 5, content: 'Edited' }, error: null });

    const result = await DatabaseService.updateReview('r1', { rating: 5, content: 'Edited', title: 'T' });

    expect(client.from).toHaveBeenCalledWith('reviews');
    const updateCall = calls.find(c => c[0] === 'update');
    expect(updateCall![1][0]).toMatchObject({ rating: 5, content: 'Edited', title: 'T' });
    const eqCall = calls.find(c => c[0] === 'eq');
    expect(eqCall![1]).toEqual(['id', 'r1']);
    expect(result).toMatchObject({ id: 'r1' });
  });

  it('does not send updated_at (DB trigger owns it)', async () => {
    const { calls } = setupMock({ data: { id: 'r1' }, error: null });
    await DatabaseService.updateReview('r1', { rating: 4, content: 'x' });
    const updateCall = calls.find(c => c[0] === 'update');
    expect(updateCall![1][0]).not.toHaveProperty('updated_at');
  });

  it('throws the trigger lock error', async () => {
    setupMock({ data: null, error: { message: 'review_locked: cannot edit content after it has received votes', code: '23514' } });
    await expect(DatabaseService.updateReview('r1', { rating: 4, content: 'x' }))
      .rejects.toMatchObject({ message: expect.stringContaining('review_locked') });
  });
});

// ---------------------------------------------------------------------------
// getListingReviews
// ---------------------------------------------------------------------------

describe('DatabaseService.getListingReviews', () => {
  it('queries "reviews" table filtered by listing_id and is_flagged=false', async () => {
    const reviewData = [{ id: 'r1', listing_id: 'l1', rating: 4, content: 'Good' }];
    const { client, calls } = setupMock({ data: reviewData, error: null });

    const result = await DatabaseService.getListingReviews('l1');

    expect(client.from).toHaveBeenCalledWith('reviews');
    const eqCalls = calls.filter(c => c[0] === 'eq');
    const listingEq = eqCalls.find(c => c[1][0] === 'listing_id');
    expect(listingEq![1]).toEqual(['listing_id', 'l1']);
    const flaggedEq = eqCalls.find(c => c[1][0] === 'is_flagged');
    expect(flaggedEq![1]).toEqual(['is_flagged', false]);
    expect(result).toEqual(reviewData);
  });

  it('returns empty array when data is null', async () => {
    setupMock({ data: null, error: null });
    const result = await DatabaseService.getListingReviews('l-empty');
    expect(result).toEqual([]);
  });

  it('throws on Supabase error', async () => {
    setupMock({ data: null, error: { message: 'reviews query failed' } });
    await expect(DatabaseService.getListingReviews('l1')).rejects.toMatchObject({ message: 'reviews query failed' });
  });
});

// ---------------------------------------------------------------------------
// getUserReviews
// ---------------------------------------------------------------------------

describe('DatabaseService.getUserReviews', () => {
  it('queries "reviews" with listing FK embed + review_votes(count), filtered by user_id', async () => {
    const row = { id: 'r1', user_id: 'u1', listing: { name: 'Test Cafe', slug: 'test-cafe' }, review_votes: [{ count: 0 }] };
    const { client, calls } = setupMock({ data: [row], error: null });

    const result = await DatabaseService.getUserReviews('u1');

    expect(client.from).toHaveBeenCalledWith('reviews');
    const selectCall = calls.find(c => c[0] === 'select');
    expect(selectCall![1][0]).toContain('review_votes(count)');
    const userEq = calls.filter(c => c[0] === 'eq').find(c => c[1][0] === 'user_id');
    expect(userEq![1]).toEqual(['user_id', 'u1']);
    expect(result[0].listing).toEqual({ name: 'Test Cafe', slug: 'test-cafe' });
    expect(result[0].review_votes).toEqual([{ count: 0 }]);
  });

  it('throws on Supabase error', async () => {
    setupMock({ data: null, error: { message: 'user reviews query failed' } });
    await expect(DatabaseService.getUserReviews('u1')).rejects.toMatchObject({ message: 'user reviews query failed' });
  });
});

// ---------------------------------------------------------------------------
// getUserFacts
// ---------------------------------------------------------------------------

describe('DatabaseService.getUserFacts', () => {
  it('queries "facts" with listing FK embed + fact_checks/fact_votes counts, filtered by user_id', async () => {
    const row = { id: 'f1', user_id: 'u1', listing: { name: 'Market X', slug: 'market-x' }, fact_checks: [{ count: 0 }], fact_votes: [{ count: 0 }] };
    const { client, calls } = setupMock({ data: [row], error: null });

    const result = await DatabaseService.getUserFacts('u1');

    expect(client.from).toHaveBeenCalledWith('facts');
    const selectCall = calls.find(c => c[0] === 'select');
    expect(selectCall![1][0]).toContain('fact_checks(count)');
    expect(selectCall![1][0]).toContain('fact_votes(count)');
    const userEq = calls.filter(c => c[0] === 'eq').find(c => c[1][0] === 'user_id');
    expect(userEq![1]).toEqual(['user_id', 'u1']);
    expect(result[0].listing).toEqual({ name: 'Market X', slug: 'market-x' });
  });

  it('throws on Supabase error', async () => {
    setupMock({ data: null, error: { message: 'user facts query failed' } });
    await expect(DatabaseService.getUserFacts('u1')).rejects.toMatchObject({ message: 'user facts query failed' });
  });
});
