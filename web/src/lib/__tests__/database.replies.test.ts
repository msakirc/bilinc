import { vi, test, expect, beforeEach } from "vitest";
// Owner replies upsert (not insert) so an owner can EDIT an existing reply
// (one response per item, UNIQUE review_id / fact_id). Mirrors mobile.
const upsert = vi.fn(() => ({ select: () => ({ single: () => ({ data: { id: "r1" }, error: null }) }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ from: () => ({ upsert }) }) }));
const { DatabaseService } = await import("@/lib/database");

beforeEach(() => upsert.mockClear());

test("respondToReview upserts on review_id conflict + sends user_id (RLS needs auth.uid()=user_id)", async () => {
  await DatabaseService.respondToReview({ reviewId: "rev1", listingId: "l1", content: "x", userId: "u-123" });
  expect(upsert).toHaveBeenCalledWith(
    expect.objectContaining({ review_id: "rev1", listing_id: "l1", content: "x", user_id: "u-123" }),
    { onConflict: "review_id" },
  );
});
test("respondToFact upserts on fact_id conflict + sends user_id", async () => {
  await DatabaseService.respondToFact({ factId: "f1", listingId: "l1", content: "x", userId: "u-123" });
  expect(upsert).toHaveBeenCalledWith(
    expect.objectContaining({ fact_id: "f1", listing_id: "l1", content: "x", user_id: "u-123" }),
    { onConflict: "fact_id" },
  );
});
