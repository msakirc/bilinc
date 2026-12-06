/**
 * DatabaseService.purgeMyStorage — KVKK media erasure before account deletion.
 * Verifies: no-session is a no-op; with a session it recursively removes the user's
 * verification media (bilinc-verification/<uid>/...) and each of their reviews'
 * photos (review-photos/reviews/<reviewId>/...).
 */

const store = { session: null as any };
const listResults: Record<string, any[]> = {};
const reviewRows = { data: [] as { id: string }[], error: null as any };
const listingPhotoRows = { data: [] as { id: string; url: string }[], error: null as any };
const removed: string[][] = [];
const deletedIn: { table: string; ids: string[] }[] = [];

jest.mock('../supabase', () => ({
  supabase: {
    auth: { getSession: () => Promise.resolve({ data: { session: store.session } }) },
    from: (t: string) => ({
      select: () => ({ eq: () => ({ range: () => Promise.resolve(t === 'listing_photos' ? listingPhotoRows : reviewRows) }) }),
      delete: () => ({ in: (_c: string, ids: string[]) => { deletedIn.push({ table: t, ids }); return Promise.resolve({ error: null }); } }),
    }),
    storage: {
      from: (bucket: string) => ({
        list: (prefix: string) =>
          Promise.resolve({ data: listResults[`${bucket}:${prefix}`] ?? [], error: null }),
        remove: (paths: string[]) => {
          removed.push(paths);
          return Promise.resolve({ error: null });
        },
      }),
    },
  },
}));
jest.mock('../dynamodb', () => ({}));
jest.mock('../search', () => ({}));

import { DatabaseService } from '../database';

beforeEach(() => {
  store.session = null;
  reviewRows.data = [];
  listingPhotoRows.data = [];
  removed.length = 0;
  deletedIn.length = 0;
  for (const k of Object.keys(listResults)) delete listResults[k];
});

describe('DatabaseService.purgeMyStorage', () => {
  it('no-ops when there is no session', async () => {
    await DatabaseService.purgeMyStorage();
    expect(removed).toEqual([]);
  });

  it('recursively removes verification media and each review\'s photos', async () => {
    store.session = { user: { id: 'u1' } };
    reviewRows.data = [{ id: 'r1' }, { id: 'r2' }];
    // verification bucket: u1/ (folder claim1) -> u1/claim1/ (file video.mp4)
    listResults['bilinc-verification:u1'] = [{ name: 'claim1', id: null }];
    listResults['bilinc-verification:u1/claim1'] = [{ name: 'video.mp4', id: 'v1' }];
    // review-photos: reviews/r1/ has a photo, reviews/r2/ is empty
    listResults['review-photos:reviews/r1'] = [{ name: '123.jpg', id: 'p1' }];
    listResults['review-photos:reviews/r2'] = [];

    await DatabaseService.purgeMyStorage();

    const flat = removed.flat();
    expect(flat).toContain('u1/claim1/video.mp4');
    expect(flat).toContain('reviews/r1/123.jpg');
    // r2 had no files → no remove call for it
    expect(flat).not.toContain('reviews/r2/');
  });

  it('erases the user\'s contributed storefront photos (blob + row)', async () => {
    store.session = { user: { id: 'u1' } };
    listingPhotoRows.data = [
      { id: 'lp1', url: 'https://x.supabase.co/storage/v1/object/public/listing-photos/listings/L1/9.webp' },
    ];

    await DatabaseService.purgeMyStorage();

    expect(removed.flat()).toContain('listings/L1/9.webp');
    expect(deletedIn).toContainEqual({ table: 'listing_photos', ids: ['lp1'] });
  });
});
