import { NextResponse } from "next/server";
import * as catalog from "@/lib/catalog/dynamodb";
import { searchResultFromCard } from "@/lib/catalog/mappers";
import { clampLimit, capField } from "@/lib/catalog/sanitize";
import { captureException } from "@/lib/crashReporting";

// Server-side category browse via the DynamoDB catalog. cityCode narrows to the
// city+category index. Returns mapped web SearchResult[].
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      categorySlug?: string;
      cityCode?: string;
      limit?: number;
    };
    const limit = clampLimit(body.limit, 20);
    const categorySlug = capField(body.categorySlug) ?? "";
    const cityCode = capField(body.cityCode);
    const { items } = cityCode
      ? await catalog.browseByCityCategory(cityCode, categorySlug, limit)
      : await catalog.browseByCategory(categorySlug, limit);
    return NextResponse.json(items.map(searchResultFromCard));
  } catch (err) {
    captureException(err, { route: "api/catalog/browse" });
    return NextResponse.json([], { status: 200 });
  }
}
