import { NextResponse } from "next/server";
import * as catalog from "@/lib/catalog/dynamodb";
import { captureException } from "@/lib/crashReporting";

// Server-side "popular brands" rail: brands ranked by child-product count
// (then engagement) via the DynamoDB catalog. Self-hides upstream when empty.
// The ranking fans out a COUNT per candidate brand, so this must NOT run per
// request: we take no request input (fixed rail size = the single caller's
// limit) which keeps the route statically cacheable, so `revalidate` actually
// applies and the fan-out runs at most once per window. Reading `req.url` here
// would force the route dynamic and silently defeat the cache.
export const runtime = "nodejs";
export const revalidate = 600;

const RAIL_SIZE = 8;

export async function GET() {
  try {
    const brands = await catalog.getPopularBrands(RAIL_SIZE);
    return NextResponse.json(brands);
  } catch (err) {
    captureException(err, { route: "api/catalog/popular-brands" });
    return NextResponse.json([], { status: 200 });
  }
}
