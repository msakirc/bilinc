import { NextResponse } from "next/server";
import * as proxy from "@/lib/search/proxy";
import { clampLimit } from "@/lib/catalog/sanitize";
import { captureException } from "@/lib/crashReporting";

// Cap the geo radius so a caller can't force a country-wide bounding-box scan.
function clampRadiusKm(value: unknown, fallback: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(Math.max(n, 0.5), 50);
}

// Server-side "businesses near you" rail. The catalog has no geo index, so the
// search proxy (Cognito-unauth SigV4 → Lambda, Node-only) does a bounding-box +
// haversine refine over the search index's lat/lng. Runs on the Node runtime
// for the same reason as /api/catalog/search (the AWS SDK never ships to the
// browser, and the Lambda Function URL has no browser CORS). Returns RAW
// NearbyResult[] (camelCase, with distanceKm) — the client maps it.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      lat?: number;
      lng?: number;
      radiusKm?: number;
      limit?: number;
    };
    if (typeof body.lat !== "number" || typeof body.lng !== "number") {
      return NextResponse.json([], { status: 200 });
    }
    const results = await proxy.searchNearby(body.lat, body.lng, {
      entityType: "business",
      radiusKm: clampRadiusKm(body.radiusKm, 10),
      limit: clampLimit(body.limit, 9),
    });
    return NextResponse.json(results);
  } catch (err) {
    captureException(err, { route: "api/catalog/nearby" });
    return NextResponse.json([], { status: 200 });
  }
}
