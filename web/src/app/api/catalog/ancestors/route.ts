import { NextResponse } from "next/server";
import { getListing } from "@/lib/catalog/dynamodb";
import { collectAncestors } from "@/lib/catalog/ancestors";
import { capField } from "@/lib/catalog/sanitize";

// Returns the ownership ancestor chain for a listing so client components
// (e.g. the report-fact tier picker) can display / select parent nodes without
// importing the server-only DynamoDB reader directly.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const id = capField(new URL(req.url).searchParams.get("id"));
  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }
  const raw = await getListing(id).catch(() => null);
  if (!raw) return NextResponse.json({ node: null, ancestors: [] });
  const ancestors = await collectAncestors(raw, getListing).catch(() => []);
  return NextResponse.json({
    node: { listingId: raw.id, name: raw.name, orgKind: raw.orgKind ?? "brand", entityType: raw.entityType },
    ancestors,
  });
}
