/**
 * Service unit tests for DatabaseService.uploadListingPhoto — the mobile
 * user-contributed storefront photo path (Layer-B). Verifies the processed image
 * goes to the listing-photos bucket and is indexed source='user' WITHOUT is_primary
 * or status (the DB source gate forces pending).
 */
import { makeSupabaseMock } from '../../../test/mocks/supabase';

const mockContainer = { client: null as any };

jest.mock('../supabase', () => ({
  supabase: new Proxy({}, {
    get(_t, prop) {
      return (mockContainer.client as any)[prop];
    },
  }),
}));

jest.mock('../dynamodb', () => ({
  getListing: jest.fn(), browseByCategory: jest.fn(), browseByCityCategory: jest.fn(),
  getRecentByType: jest.fn(), getBrandProducts: jest.fn(), batchGetCards: jest.fn(),
}));
jest.mock('../search', () => ({ searchListings: jest.fn(), searchSuggestions: jest.fn(), searchNearby: jest.fn() }));

// mockProcessStorefrontImage is exercised by its own test; here we stub it so no
// native ImageManipulator is needed and we can assert the upload/insert wiring.
const mockProcessStorefrontImage = jest.fn(async (uri: string) => `${uri}.webp`);
jest.mock('../imageProcessing', () => ({
  processStorefrontImage: (uri: string) => mockProcessStorefrontImage(uri),
  STOREFRONT_MAX_DIM: 1600,
}));

import { DatabaseService } from '../database';

function setupMock(result: { data?: any; error?: any }) {
  const mock = makeSupabaseMock(result);
  mockContainer.client = mock.client;
  return mock;
}

beforeEach(() => {
  mockProcessStorefrontImage.mockClear();
  // uploadListingPhoto fetches the processed file to get a blob before upload.
  (global as any).fetch = jest.fn(async () => ({ blob: async () => ({ size: 1 }) }));
});

describe('DatabaseService.uploadListingPhoto', () => {
  it('processes each image, uploads to listing-photos, and indexes it source=user', async () => {
    const { client, calls } = setupMock({
      data: { session: { user: { id: 'u1' } } },
      error: null,
    });

    await DatabaseService.uploadListingPhoto('l1', ['file:///a.jpg', 'file:///b.jpg'], 3);

    // Each picked image is processed client-side first (EXIF strip + webp).
    expect(mockProcessStorefrontImage).toHaveBeenCalledTimes(2);
    // Uploaded to the dedicated bucket.
    expect(client.storage.from).toHaveBeenCalledWith('listing-photos');
    // Indexed in listing_photos.
    expect(client.from).toHaveBeenCalledWith('listing_photos');
    const inserts = calls.filter(c => c[0] === 'insert');
    expect(inserts).toHaveLength(2);
    expect(inserts[0][1][0]).toMatchObject({
      listing_id: 'l1', uploaded_by: 'u1', source: 'user', sort_order: 3,
    });
    expect(inserts[1][1][0]).toMatchObject({ sort_order: 4 });
  });

  it('never sets is_primary or status (source gate owns status; S1 collision)', async () => {
    const { calls } = setupMock({ data: { session: { user: { id: 'u1' } } }, error: null });
    await DatabaseService.uploadListingPhoto('l1', ['file:///a.jpg']);
    const insert = calls.find(c => c[0] === 'insert')![1][0];
    expect(insert).not.toHaveProperty('is_primary');
    expect(insert).not.toHaveProperty('status');
    expect(insert.sort_order).toBe(0); // default startOrder
  });

  it('is best-effort per file: a failed upload is swallowed, not thrown', async () => {
    setupMock({ data: { session: { user: { id: 'u1' } }, error: { message: 'boom' } }, error: { message: 'boom' } });
    await expect(
      DatabaseService.uploadListingPhoto('l1', ['file:///a.jpg']),
    ).resolves.toBeUndefined();
  });

  it('uploads with an explicit image/webp content-type', async () => {
    const { client } = setupMock({ data: { session: { user: { id: 'u1' } } }, error: null });
    const uploadSpy = jest.fn(() => Promise.resolve({ error: null }));
    (client.storage.from as jest.Mock).mockReturnValue({
      upload: uploadSpy,
      getPublicUrl: () => ({ data: { publicUrl: 'http://x/y.webp' } }),
      remove: jest.fn(() => Promise.resolve({ error: null })),
    });
    await DatabaseService.uploadListingPhoto('l1', ['file:///a.jpg']);
    expect(uploadSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\.webp$/),
      expect.anything(),
      { contentType: 'image/webp', upsert: false },
    );
  });

  it('throws (not silent success) when the session has expired — no NULL uploaded_by', async () => {
    setupMock({ data: {}, error: null }); // no session
    await expect(
      DatabaseService.uploadListingPhoto('l1', ['file:///a.jpg']),
    ).rejects.toThrow('not authenticated');
  });

  it('removes the orphaned storage object when the row insert fails', async () => {
    // upload succeeds, but the listing_photos insert (builder result) errors.
    const { client } = setupMock({ data: { session: { user: { id: 'u1' } } }, error: { message: 'rls denied' } });
    const removeSpy = jest.fn(() => Promise.resolve({ error: null }));
    (client.storage.from as jest.Mock).mockReturnValue({
      upload: () => Promise.resolve({ error: null }),
      getPublicUrl: () => ({ data: { publicUrl: 'http://x/y.webp' } }),
      remove: removeSpy,
    });
    await DatabaseService.uploadListingPhoto('l1', ['file:///a.jpg']);
    expect(removeSpy).toHaveBeenCalledWith([expect.stringMatching(/^listings\/l1\/.*\.webp$/)]);
  });
});
