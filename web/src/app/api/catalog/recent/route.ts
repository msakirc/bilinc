import { NextResponse } from "next/server";
import * as catalog from "@/lib/catalog/dynamodb";
import { listingFromCard } from "@/lib/catalog/mappers";
import { clampLimit, capField } from "@/lib/catalog/sanitize";
import { captureException } from "@/lib/crashReporting";

// Server-side "recently added" listings by entity type via the DynamoDB
// catalog. Backs both trending and recently-added homepage rails. Returns
// mapped web Listing[].
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const type = capField(searchParams.get("type")) ?? "business";
    // Clamp caller-supplied limit (parity with the POST routes) — a query-string
    // value is a string, so coerce first; absent/invalid falls back to 5.
    const limitParam = searchParams.get("limit");
    const limit = clampLimit(limitParam ? Number(limitParam) : undefined, 5);
    const cards = await catalog.getRecentByType(type, limit);
    return NextResponse.json(cards.map(listingFromCard));
  } catch (err) {
    captureException(err, { route: "api/catalog/recent" });
    return NextResponse.json([], { status: 200 });
  }
}
