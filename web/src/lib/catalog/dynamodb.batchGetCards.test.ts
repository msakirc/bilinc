/**
 * Unit tests for batchGetCards in web/src/lib/catalog/dynamodb.ts.
 *
 * The web module uses @aws-sdk/lib-dynamodb BatchGetCommand (not hand-rolled
 * fetch like mobile). We mock the SDK send() seam so the real chunking,
 * parseCard, and order-restoration logic runs through.
 *
 * Tests mirror the mobile batchGetCards suite (dynamodb.test.ts §batchGetCards)
 * at the contract level: chunking >100, order preserved, missing ids dropped.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// ── SDK mocks ─────────────────────────────────────────────────────────────
// Hoist the send spy before any module import so vi.mock hoisting picks it up.
const sendMock = vi.hoisted(() => vi.fn());

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function DynamoDBClient() { return {}; }),
}));

vi.mock("@aws-sdk/lib-dynamodb", () => ({
  DynamoDBDocumentClient: {
    from: vi.fn().mockReturnValue({ send: sendMock }),
  },
  GetCommand: vi.fn(function GetCommand(input: unknown) { return { input }; }),
  QueryCommand: vi.fn(function QueryCommand(input: unknown) { return { input }; }),
  BatchGetCommand: vi.fn(function BatchGetCommand(input: unknown) { return { input }; }),
}));

vi.mock("@aws-sdk/credential-providers", () => ({
  fromCognitoIdentityPool: vi.fn().mockReturnValue({}),
}));

vi.mock("@/lib/aws/config", () => ({
  AWS_REGION: "eu-central-1",
  COGNITO_IDENTITY_POOL_ID: "eu-central-1:test-pool",
  DYNAMODB_TABLE: "test-table",
}));

// ── React cache() passthrough ──────────────────────────────────────────────
vi.mock("react", async (importOriginal) => {
  const real = await importOriginal<typeof import("react")>();
  return { ...real, cache: (fn: unknown) => fn };
});

// Import after all mocks are in place.
import { batchGetCards } from "./dynamodb";

// ── Helpers ────────────────────────────────────────────────────────────────

/** Build a minimal card-shaped DynamoDB item for a given id. */
function makeItem(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    PK: `L#${id}`,
    SK: "META",
    name: `Name-${id}`,
    slug: `slug-${id}`,
    entityType: "business",
    rating: 4.0,
    totalReviews: 5,
    ...overrides,
  };
}

/** Mock send() to return a BatchGet response containing exactly the provided items. */
function mockBatchResponse(items: Record<string, unknown>[]) {
  sendMock.mockResolvedValueOnce({
    Responses: { "test-table": items },
    UnprocessedKeys: {},
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ── Tests ──────────────────────────────────────────────────────────────────

describe("batchGetCards (web dynamodb)", () => {
  it("returns [] for empty ids without calling send()", async () => {
    const result = await batchGetCards([]);
    expect(result).toEqual([]);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("fetches a single chunk of ≤100 ids and returns parsed cards", async () => {
    mockBatchResponse([makeItem("a"), makeItem("b")]);
    const result = await batchGetCards(["a", "b"]);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(2);
    expect(result.map((c) => c.id)).toEqual(expect.arrayContaining(["a", "b"]));
  });

  it("strips the L# prefix from PK to produce the card id", async () => {
    mockBatchResponse([makeItem("myid")]);
    const [card] = await batchGetCards(["myid"]);
    expect(card.id).toBe("myid");
  });

  it("maps name, slug, entityType correctly", async () => {
    mockBatchResponse([makeItem("x", { name: "Test İşletme", slug: "test-isletme", entityType: "brand" })]);
    const [card] = await batchGetCards(["x"]);
    expect(card.name).toBe("Test İşletme");
    expect(card.slug).toBe("test-isletme");
    expect(card.entityType).toBe("brand");
  });

  it("passes through orgKind when present on the full META item", async () => {
    mockBatchResponse([makeItem("co1", { orgKind: "company", entityType: "brand" })]);
    const [card] = await batchGetCards(["co1"]);
    expect(card.orgKind).toBe("company");
    expect(card.entityType).toBe("brand");
  });

  it("leaves orgKind undefined when absent from the item", async () => {
    mockBatchResponse([makeItem("b1")]);
    const [card] = await batchGetCards(["b1"]);
    expect(card.orgKind).toBeUndefined();
  });

  it("chunks >100 ids into separate BatchGetItem calls", async () => {
    // 150 ids: expect two calls (100 + 50).
    const ids = Array.from({ length: 150 }, (_, i) => `id${i}`);
    // First chunk: 100 items
    sendMock.mockResolvedValueOnce({
      Responses: { "test-table": ids.slice(0, 100).map((id) => makeItem(id)) },
    });
    // Second chunk: 50 items
    sendMock.mockResolvedValueOnce({
      Responses: { "test-table": ids.slice(100).map((id) => makeItem(id)) },
    });

    const cards = await batchGetCards(ids);

    expect(sendMock).toHaveBeenCalledTimes(2);
    expect(cards).toHaveLength(150);
    expect(cards.map((c) => c.id).sort()).toEqual(ids.slice().sort());
  });

  it("drops missing ids (BatchGetItem silently omits unresolved keys)", async () => {
    // Request 3, return only 2.
    mockBatchResponse([makeItem("a"), makeItem("c")]);
    const result = await batchGetCards(["a", "b", "c"]);
    expect(result).toHaveLength(2);
    expect(result.map((c) => c.id)).toEqual(expect.arrayContaining(["a", "c"]));
    expect(result.map((c) => c.id)).not.toContain("b");
  });

  it("converts rating and totalReviews to numbers", async () => {
    // The DynamoDB document client already unmarshalls to JS numbers, but
    // parseCard passes them through Number() — verify no NaN from the conversion.
    mockBatchResponse([makeItem("r1", { rating: 3.7, totalReviews: 42 })]);
    const [card] = await batchGetCards(["r1"]);
    expect(card.rating).toBe(3.7);
    expect(card.totalReviews).toBe(42);
  });

  it("defaults rating and totalReviews to 0 when absent", async () => {
    const raw = makeItem("r0");
    delete (raw as Record<string, unknown>).rating;
    delete (raw as Record<string, unknown>).totalReviews;
    mockBatchResponse([raw]);
    const [card] = await batchGetCards(["r0"]);
    expect(card.rating).toBe(0);
    expect(card.totalReviews).toBe(0);
  });

  // ── Fix 1: dedupe ──────────────────────────────────────────────────────────

  it("deduplicates input ids so BatchGetItem Keys contain no duplicates", async () => {
    // Provide 3 ids with one duplicate; expect only 2 unique keys in the request.
    mockBatchResponse([makeItem("a"), makeItem("b")]);
    const result = await batchGetCards(["a", "b", "a"]);

    // Only one send() call, with exactly 2 Keys.
    expect(sendMock).toHaveBeenCalledTimes(1);
    const requestItems = (sendMock.mock.calls[0][0] as { input: { RequestItems: Record<string, { Keys: unknown[] }> } }).input.RequestItems;
    const keys = requestItems["test-table"].Keys;
    expect(keys).toHaveLength(2);

    // Both unique cards returned.
    expect(result).toHaveLength(2);
    expect(result.map((c) => c.id).sort()).toEqual(["a", "b"]);
  });

  it("preserves first-occurrence order of unique ids in Keys", async () => {
    mockBatchResponse([makeItem("x"), makeItem("y"), makeItem("z")]);
    await batchGetCards(["z", "x", "y", "x", "z"]);

    const requestItems = (sendMock.mock.calls[0][0] as { input: { RequestItems: Record<string, { Keys: Array<{ PK: string }> }> } }).input.RequestItems;
    const pks = requestItems["test-table"].Keys.map((k) => k.PK);
    // First-occurrence order: z, x, y
    expect(pks).toEqual(["L#z", "L#x", "L#y"]);
  });

  // ── Fix 2: UnprocessedKeys retry ──────────────────────────────────────────

  it("retries UnprocessedKeys and includes those items in the final result", async () => {
    // First call: returns item "a", leaves "b" unprocessed.
    sendMock.mockResolvedValueOnce({
      Responses: { "test-table": [makeItem("a")] },
      UnprocessedKeys: {
        "test-table": { Keys: [{ PK: "L#b", SK: "META" }] },
      },
    });
    // Second call (retry): returns item "b", nothing unprocessed.
    sendMock.mockResolvedValueOnce({
      Responses: { "test-table": [makeItem("b")] },
      UnprocessedKeys: {},
    });

    const result = await batchGetCards(["a", "b"]);

    expect(sendMock).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(2);
    expect(result.map((c) => c.id).sort()).toEqual(["a", "b"]);
  });

  it("stops retrying after MAX_UNPROCESSED_RETRIES and returns what was collected", async () => {
    // All 4 calls return a partial result with unprocessed keys remaining,
    // simulating persistent throttling. We expect exactly 4 calls (1 initial + 3 retries).
    const unprocessed = { "test-table": { Keys: [{ PK: "L#stuck", SK: "META" }] } };
    sendMock
      .mockResolvedValueOnce({ Responses: { "test-table": [makeItem("ok")] }, UnprocessedKeys: unprocessed })
      .mockResolvedValueOnce({ Responses: { "test-table": [] }, UnprocessedKeys: unprocessed })
      .mockResolvedValueOnce({ Responses: { "test-table": [] }, UnprocessedKeys: unprocessed })
      .mockResolvedValueOnce({ Responses: { "test-table": [] }, UnprocessedKeys: unprocessed });

    const result = await batchGetCards(["ok", "stuck"]);

    // 1 initial + 3 retries = 4 calls total.
    expect(sendMock).toHaveBeenCalledTimes(4);
    // Only the item returned before the cap was hit is in the result.
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("ok");
  });
});
