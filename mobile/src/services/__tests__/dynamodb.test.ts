/**
 * Pure unit tests for parseListing and parseCard (internal DynamoDB helpers).
 *
 * parseListing and parseCard are not exported, so we test them indirectly
 * through the exported getListing() / browseByCategory() and assert the exact
 * output shape.
 *
 * dynamodb.ts no longer uses the @aws-sdk DynamoDB client (it crashes on RN
 * release builds — see the file header) — it signs raw DynamoDB JSON-API
 * requests by hand (SigV4 + pure-JS SHA-256) and POSTs them with fetch. So the
 * mocked I/O boundary here is the network seam:
 *   - ../search.cognitoUnauthCredentials → a STATIC credential object, so the
 *     REAL @smithy SignatureV4 signs without a Cognito fetch.
 *   - global.fetch → canned DynamoDB wire responses (typed attribute-values),
 *     which the real unmarshall() in dynamodb.ts converts back to plain JS.
 * The functions under test are never mocked.
 */

jest.mock('../../config/aws', () => ({
  AWS_REGION: 'eu-west-1',
  COGNITO_IDENTITY_POOL_ID: 'eu-west-1:test-pool',
  DYNAMODB_TABLE: 'test-table',
}));

// Static creds → the real SignatureV4 signs in-process (pure-JS SHA-256), no
// network. Replaces the real provider that would fetch Cognito.
jest.mock('../search', () => ({
  cognitoUnauthCredentials: {
    accessKeyId: 'AKIDTEST',
    secretAccessKey: 'secretkeytest',
    sessionToken: 'sessiontokentest',
  },
}));

// Import after mocks are set up.
import { getListing, browseByCategory, batchGetCards } from '../dynamodb';

// ─── DDB wire helpers ───────────────────────────────────────────────────────
// Marshal plain JS → typed attribute-values, mirroring DynamoDB's wire format,
// so the real unmarshall() in dynamodb.ts has something authentic to parse.
function av(v: any): any {
  if (v === null || v === undefined) return { NULL: true };
  if (Array.isArray(v)) return { L: v.map(av) };
  switch (typeof v) {
    case 'string': return { S: v };
    case 'number': return { N: String(v) };
    case 'boolean': return { BOOL: v };
    case 'object': return { M: item(v) };
    default: return { S: String(v) };
  }
}
function item(obj: Record<string, any>): any {
  const out: any = {};
  for (const [k, val] of Object.entries(obj)) if (val !== undefined) out[k] = av(val);
  return out;
}

// Replace the honesty-guard fetch (jest.setup.js) with a canned DDB response.
function mockFetchJson(body: any) {
  (global.fetch as unknown as jest.Mock) = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => body,
  });
}
function mockFetchReject(err: Error) {
  (global.fetch as unknown as jest.Mock) = jest.fn().mockRejectedValue(err);
}
function lastFetchBody(): any {
  const calls = (global.fetch as unknown as jest.Mock).mock.calls;
  return JSON.parse(calls[calls.length - 1][1].body);
}

describe('parseListing (via getListing)', () => {
  it('strips L# prefix from PK to produce id', async () => {
    mockFetchJson({ Item: item({
      PK: 'L#abc123', SK: 'META', name: 'Test Biz', slug: 'test-biz',
      entityType: 'business', status: 'active', rating: '4.5', totalReviews: '10',
      createdAt: '2026-01-01T00:00:00Z',
    }) });
    const result = await getListing('abc123');
    expect(result).not.toBeNull();
    expect(result!.id).toBe('abc123');
  });

  it('converts rating and totalReviews strings to numbers', async () => {
    mockFetchJson({ Item: item({
      PK: 'L#id1', SK: 'META', name: 'Cafe', slug: 'cafe', entityType: 'business',
      status: 'active', rating: '3.7', totalReviews: '42', createdAt: '2026-01-01T00:00:00Z',
    }) });
    const result = await getListing('id1');
    expect(result!.rating).toBe(3.7);
    expect(result!.totalReviews).toBe(42);
  });

  it('defaults rating and totalReviews to 0 when absent', async () => {
    mockFetchJson({ Item: item({
      PK: 'L#id2', SK: 'META', name: 'New Place', slug: 'new-place', entityType: 'business',
      status: 'active', createdAt: '2026-01-01T00:00:00Z',
      // rating and totalReviews intentionally omitted
    }) });
    const result = await getListing('id2');
    expect(result!.rating).toBe(0);
    expect(result!.totalReviews).toBe(0);
  });

  it('converts latitude and longitude strings to numbers when present', async () => {
    mockFetchJson({ Item: item({
      PK: 'L#id3', SK: 'META', name: 'Located Biz', slug: 'located-biz', entityType: 'business',
      status: 'active', rating: '0', totalReviews: '0', createdAt: '2026-01-01T00:00:00Z',
      latitude: '41.0082', longitude: '28.9784',
    }) });
    const result = await getListing('id3');
    expect(result!.latitude).toBe(41.0082);
    expect(result!.longitude).toBe(28.9784);
  });

  it('leaves latitude and longitude undefined when absent', async () => {
    mockFetchJson({ Item: item({
      PK: 'L#id4', SK: 'META', name: 'No Coords', slug: 'no-coords', entityType: 'business',
      status: 'active', rating: '0', totalReviews: '0', createdAt: '2026-01-01T00:00:00Z',
    }) });
    const result = await getListing('id4');
    expect(result!.latitude).toBeUndefined();
    expect(result!.longitude).toBeUndefined();
  });

  it('strips L# prefix from parentId when present', async () => {
    mockFetchJson({ Item: item({
      PK: 'L#child1', SK: 'META', name: 'Branch', slug: 'branch', entityType: 'business',
      status: 'active', rating: '0', totalReviews: '0', createdAt: '2026-01-01T00:00:00Z',
      parentId: 'L#parent99',
    }) });
    const result = await getListing('child1');
    expect(result!.parentId).toBe('parent99');
  });

  it('leaves parentId undefined when not present in raw item', async () => {
    mockFetchJson({ Item: item({
      PK: 'L#standalone', SK: 'META', name: 'Standalone', slug: 'standalone', entityType: 'business',
      status: 'active', rating: '0', totalReviews: '0', createdAt: '2026-01-01T00:00:00Z',
    }) });
    const result = await getListing('standalone');
    expect(result!.parentId).toBeUndefined();
  });

  it('returns null when DynamoDB item is not found', async () => {
    mockFetchJson({}); // no Item key
    const result = await getListing('nonexistent');
    expect(result).toBeNull();
  });

  it('propagates DynamoDB request errors', async () => {
    mockFetchReject(new Error('DynamoDB unavailable'));
    await expect(getListing('any')).rejects.toThrow('DynamoDB unavailable');
  });

  it('sends GetItem with Key PK=L#<id> and SK=META', async () => {
    mockFetchJson({});
    await getListing('myid');
    expect(lastFetchBody().Key).toEqual({ PK: { S: 'L#myid' }, SK: { S: 'META' } });
  });

  it('sends GetItem with Key PK prefix L# exactly (not an empty string)', async () => {
    mockFetchJson({});
    await getListing('abc');
    const body = lastFetchBody();
    expect(body.Key.PK).toEqual({ S: 'L#abc' });
    expect(body.Key.SK).toEqual({ S: 'META' });
  });
});

describe('parseCard (via browseByCategory)', () => {
  it('strips L# prefix from PK to produce card id', async () => {
    mockFetchJson({ Items: [item({
      PK: 'L#card1', name: 'Card Biz', slug: 'card-biz', entityType: 'business',
      cityCode: '34', rating: '4.0', totalReviews: '5',
    })] });
    const { items } = await browseByCategory('restaurant');
    expect(items[0].id).toBe('card1');
  });

  it('maps name, slug, entityType, cityCode correctly', async () => {
    mockFetchJson({ Items: [item({
      PK: 'L#card2', name: 'Istanbul Kebap', slug: 'istanbul-kebap', entityType: 'business',
      cityCode: '34', rating: '4.2', totalReviews: '88',
    })] });
    const { items } = await browseByCategory('food');
    expect(items[0].name).toBe('Istanbul Kebap');
    expect(items[0].slug).toBe('istanbul-kebap');
    expect(items[0].entityType).toBe('business');
    expect(items[0].cityCode).toBe('34');
  });

  it('converts rating and totalReviews strings to numbers', async () => {
    mockFetchJson({ Items: [item({
      PK: 'L#card3', name: 'Rated Place', slug: 'rated-place', entityType: 'business',
      rating: '3.9', totalReviews: '21',
    })] });
    const { items } = await browseByCategory('any');
    expect(items[0].rating).toBe(3.9);
    expect(items[0].totalReviews).toBe(21);
  });

  it('defaults rating and totalReviews to 0 when absent from raw item', async () => {
    mockFetchJson({ Items: [item({
      PK: 'L#card4', name: 'Unrated', slug: 'unrated', entityType: 'business',
    })] });
    const { items } = await browseByCategory('any');
    expect(items[0].rating).toBe(0);
    expect(items[0].totalReviews).toBe(0);
  });

  it('passes through photos array as-is', async () => {
    const photos = [{ url: 'https://example.com/img.jpg', primary: true }];
    mockFetchJson({ Items: [item({
      PK: 'L#card5', name: 'Photo Biz', slug: 'photo-biz', entityType: 'business',
      rating: '0', totalReviews: '0', photos,
    })] });
    const { items } = await browseByCategory('any');
    expect(items[0].photos).toEqual(photos);
  });

  it('leaves photos undefined when not present in raw item', async () => {
    mockFetchJson({ Items: [item({
      PK: 'L#card6', name: 'No Photos', slug: 'no-photos', entityType: 'business',
      rating: '0', totalReviews: '0',
    })] });
    const { items } = await browseByCategory('any');
    expect(items[0].photos).toBeUndefined();
  });

  it('returns empty array and no lastKey when Items is empty', async () => {
    mockFetchJson({ Items: [] });
    const { items, lastKey } = await browseByCategory('empty-cat');
    expect(items).toHaveLength(0);
    expect(lastKey).toBeUndefined();
  });

  it('returns lastKey when DynamoDB returns LastEvaluatedKey', async () => {
    const nextKey = { PK: { S: 'L#next' }, GSI1SK: { S: 'R#4.0#L#next' } };
    mockFetchJson({ Items: [], LastEvaluatedKey: nextKey });
    const { lastKey } = await browseByCategory('any');
    expect(lastKey).toEqual(nextKey);
  });

  it('queries the GSI1-category index with the correct KeyConditionExpression', async () => {
    mockFetchJson({ Items: [] });
    await browseByCategory('restaurant');
    const body = lastFetchBody();
    expect(body.IndexName).toBe('GSI1-category');
    expect(body.KeyConditionExpression).toBe('GSI1PK = :pk');
  });

  it('queries with ExpressionAttributeValues :pk = CAT#<slug>', async () => {
    mockFetchJson({ Items: [] });
    await browseByCategory('food');
    expect(lastFetchBody().ExpressionAttributeValues).toEqual({ ':pk': { S: 'CAT#food' } });
  });
});

describe('batchGetCards', () => {
  // Echo every requested key back as a card item, so we can assert chunking +
  // full hydration through the real BatchGetItem marshalling.
  function mockFetchEcho() {
    (global.fetch as unknown as jest.Mock) = jest.fn().mockImplementation((_url, opts) => {
      const keys = JSON.parse(opts.body).RequestItems['test-table'].Keys;
      const items = keys.map((k: any) =>
        item({ PK: k.PK.S, name: `n-${k.PK.S}`, slug: 's', entityType: 'business', rating: '0', totalReviews: '0' }),
      );
      return Promise.resolve({ ok: true, json: async () => ({ Responses: { 'test-table': items } }) });
    });
  }

  it('returns [] without any network call for empty ids', async () => {
    mockFetchJson({});
    const cards = await batchGetCards([]);
    expect(cards).toEqual([]);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('sends BatchGetItem with PK=L#<id>, SK=META keys', async () => {
    mockFetchEcho();
    await batchGetCards(['a', 'b']);
    const keys = JSON.parse((global.fetch as unknown as jest.Mock).mock.calls[0][1].body)
      .RequestItems['test-table'].Keys;
    expect(keys).toEqual([
      { PK: { S: 'L#a' }, SK: { S: 'META' } },
      { PK: { S: 'L#b' }, SK: { S: 'META' } },
    ]);
  });

  it('chunks >100 ids into separate 100+50 BatchGetItem calls and returns every card', async () => {
    mockFetchEcho();
    const ids = Array.from({ length: 150 }, (_, i) => `id${i}`);
    const cards = await batchGetCards(ids);

    const calls = (global.fetch as unknown as jest.Mock).mock.calls;
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[0][1].body).RequestItems['test-table'].Keys).toHaveLength(100);
    expect(JSON.parse(calls[1][1].body).RequestItems['test-table'].Keys).toHaveLength(50);
    // All 150 hydrated, L# stripped.
    expect(cards.map((c) => c.id).sort()).toEqual(ids.slice().sort());
  });

  // ── Fix 1: dedupe ─────────────────────────────────────────────────────────

  it('deduplicates input ids so BatchGetItem Keys contain no duplicates', async () => {
    // 3 ids with one duplicate → only 2 unique Keys in the request.
    mockFetchEcho();
    const cards = await batchGetCards(['a', 'b', 'a']);

    const calls = (global.fetch as unknown as jest.Mock).mock.calls;
    expect(calls).toHaveLength(1);
    const keys = JSON.parse(calls[0][1].body).RequestItems['test-table'].Keys;
    expect(keys).toHaveLength(2);

    // Both unique cards returned.
    expect(cards).toHaveLength(2);
    expect(cards.map((c) => c.id).sort()).toEqual(['a', 'b']);
  });

  it('preserves first-occurrence order of unique ids in Keys', async () => {
    mockFetchEcho();
    await batchGetCards(['z', 'x', 'y', 'x', 'z']);

    const calls = (global.fetch as unknown as jest.Mock).mock.calls;
    const keys = JSON.parse(calls[0][1].body).RequestItems['test-table'].Keys;
    // First-occurrence order: z, x, y
    expect(keys.map((k: any) => k.PK.S)).toEqual(['L#z', 'L#x', 'L#y']);
  });

  // ── Fix 2: UnprocessedKeys retry ─────────────────────────────────────────

  it('retries UnprocessedKeys and includes those items in the final result', async () => {
    let callCount = 0;
    (global.fetch as unknown as jest.Mock) = jest.fn().mockImplementation((_url, opts) => {
      callCount++;
      const body = JSON.parse(opts.body);
      if (callCount === 1) {
        // First call: return item "a", leave "b" unprocessed.
        return Promise.resolve({
          ok: true,
          json: async () => ({
            Responses: { 'test-table': [item({ PK: 'L#a', name: 'n-a', slug: 's', entityType: 'business', rating: '0', totalReviews: '0' })] },
            UnprocessedKeys: { 'test-table': { Keys: [{ PK: { S: 'L#b' }, SK: { S: 'META' } }] } },
          }),
        });
      }
      // Second call (retry the unprocessed key): return item "b".
      const keys = body.RequestItems['test-table'].Keys;
      const items = keys.map((k: any) =>
        item({ PK: k.PK.S, name: `n-${k.PK.S}`, slug: 's', entityType: 'business', rating: '0', totalReviews: '0' }),
      );
      return Promise.resolve({
        ok: true,
        json: async () => ({ Responses: { 'test-table': items }, UnprocessedKeys: {} }),
      });
    });

    const cards = await batchGetCards(['a', 'b']);
    expect((global.fetch as unknown as jest.Mock).mock.calls).toHaveLength(2);
    expect(cards).toHaveLength(2);
    expect(cards.map((c) => c.id).sort()).toEqual(['a', 'b']);
  });

  it('stops retrying after 3 retries and returns what was collected', async () => {
    let callCount = 0;
    (global.fetch as unknown as jest.Mock) = jest.fn().mockImplementation(() => {
      callCount++;
      return Promise.resolve({
        ok: true,
        json: async () => ({
          Responses: { 'test-table': callCount === 1
            ? [item({ PK: 'L#ok', name: 'ok', slug: 's', entityType: 'business', rating: '0', totalReviews: '0' })]
            : [] },
          UnprocessedKeys: { 'test-table': { Keys: [{ PK: { S: 'L#stuck' }, SK: { S: 'META' } }] } },
        }),
      });
    });

    const cards = await batchGetCards(['ok', 'stuck']);
    // 1 initial + 3 retries = 4 calls.
    expect((global.fetch as unknown as jest.Mock).mock.calls).toHaveLength(4);
    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe('ok');
  });
});
