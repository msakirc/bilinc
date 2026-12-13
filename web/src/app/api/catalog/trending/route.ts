import { NextResponse } from "next/server";
import * as catalog from "@/lib/catalog/dynamodb";
import { listingFromCard } from "@/lib/catalog/mappers";
import { clampLimit } from "@/lib/catalog/sanitize";
import { createAnonClient } from "@/lib/supabase/anon";
import { captureException } from "@/lib/crashReporting";

// Real home "trending". Supabase ranks listing ids by recent engagement
// (public.get_trending_listings, db/trending.sql); we hydrate cards from the
// DynamoDB serving projection and restore the RPC score order (BatchGetItem
// reorders/drops). Mirrors mobile DatabaseService.getTrendingListings. On an
// empty ranking OR any error, falls back to the recently-added-with-reviews
// cold-start heuristic so the rail still renders on a fresh catalog (user
// engagement lives in Supabase, not the catalog, so serving items read
// rating/reviews=0 until it accrues). Returns mapped web Listing[].
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WINDOW_DAYS = 30;

// Cold-start: recently-added businesses that have any reviews, best first.
async function coldStart(limit: number) {
  const items = await catalog.getRecentByType("business", limit * 3);
  return items
    .filter((i) => i.totalReviews > 0)
    .sort((a, b) => b.totalReviews - a.totalReviews)
    .slice(0, limit)
    .map(listingFromCard);
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const limitParam = searchParams.get("limit");
  const limit = clampLimit(limitParam ? Number(limitParam) : undefined, 5);

  try {
    const supabase = createAnonClient();
    const { data, error } = await supabase.rpc("get_trending_listings", {
      p_limit: limit,
      p_days: WINDOW_DAYS,
    });
    if (error) throw error;

    const ids = ((data ?? []) as Array<{ listing_id?: string }>)
      .map((r) => r.listing_id)
      .filter((id): id is string => Boolean(id));

    if (ids.length > 0) {
      const cards = await catalog.batchGetCards(ids);
      // Restore RPC ranking (BatchGetItem reorders) and drop un-hydratable ids.
      // The RPC only ranks businesses, so backfill entityType defensively for
      // any serving item missing the top-level attribute (parity with
      // getRecentByType) — otherwise the card's type badge renders blank.
      const byId = new Map(cards.map((c) => [c.id, c]));
      const ordered = ids
        .map((id) => byId.get(id))
        .filter((c): c is NonNullable<typeof c> => c != null)
        .map((c) => ({ ...c, entityType: c.entityType || "business" }));
      if (ordered.length > 0) {
        return NextResponse.json(ordered.map(listingFromCard));
      }
    }
    // RPC ranked nothing (fresh catalog) → cold-start.
  } catch (err) {
    captureException(err, { route: "api/catalog/trending" });
    // RPC or hydration failed → cold-start.
  }

  try {
    return NextResponse.json(await coldStart(limit));
  } catch (err) {
    captureException(err, { route: "api/catalog/trending" });
    return NextResponse.json([], { status: 200 });
  }
}
