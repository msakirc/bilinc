import { test, expect, vi, beforeEach } from "vitest";

// Light NextResponse shim so we read body/status without booting Next internals.
vi.mock("next/server", () => ({
  NextResponse: {
    json: (data: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => data,
    }),
  },
}));

vi.mock("@/lib/catalog/dynamodb", () => ({
  getListing: vi.fn(),
}));
vi.mock("@/lib/catalog/ancestors", () => ({
  collectAncestors: vi.fn(),
}));

import { getListing } from "@/lib/catalog/dynamodb";
import { collectAncestors } from "@/lib/catalog/ancestors";
import { GET } from "@/app/api/catalog/ancestors/route";

const gl = getListing as unknown as ReturnType<typeof vi.fn>;
const ca = collectAncestors as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  gl.mockReset();
  ca.mockReset();
});

test("returns the node plus its ancestors", async () => {
  gl.mockResolvedValue({ id: "n1", name: "Tevo", orgKind: "brand", entityType: "business" });
  ca.mockResolvedValue([{ listingId: "a1", name: "Demirçe", orgKind: "company" }]);
  const res = await GET(new Request("http://x/api/catalog/ancestors?id=n1"));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.node).toEqual({ listingId: "n1", name: "Tevo", orgKind: "brand", entityType: "business" });
  expect(body.ancestors).toHaveLength(1);
});

test("missing id -> 400", async () => {
  const res = await GET(new Request("http://x/api/catalog/ancestors"));
  expect(res.status).toBe(400);
});

test("unknown listing -> node null, empty ancestors", async () => {
  gl.mockResolvedValue(null);
  const res = await GET(new Request("http://x/api/catalog/ancestors?id=nope"));
  const body = await res.json();
  expect(body.node).toBeNull();
  expect(body.ancestors).toEqual([]);
});
