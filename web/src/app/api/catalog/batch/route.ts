import { NextResponse } from "next/server";
import { batchGetCards } from "@/lib/catalog/dynamodb";
import { captureException } from "@/lib/crashReporting";

// Server-side batch name-lookup for catalog ids (DynamoDB). Used by the admin
// ownership-override UI to resolve child_cid/parent_cid → human-readable names.
// GET /api/catalog/batch?ids=a,b,c  (cap 100 ids per call)
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IDS = 100;

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const raw = searchParams.get("ids") ?? "";
    const ids = raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .slice(0, MAX_IDS);

    if (ids.length === 0) {
      return NextResponse.json([]);
    }

    const cards = await batchGetCards(ids);
    return NextResponse.json(
      cards.map((c) => ({ id: c.id, name: c.name, entityType: c.entityType })),
    );
  } catch (err) {
    captureException(err, { route: "api/catalog/batch" });
    return NextResponse.json([], { status: 200 });
  }
}
