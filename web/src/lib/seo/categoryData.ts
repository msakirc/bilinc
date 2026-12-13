import { cache } from "react";
import { createAnonClient } from "@/lib/supabase/anon";
import { HOME_CATEGORIES } from "@/lib/categories/homeCategories";
import * as catalog from "@/lib/catalog/dynamodb";
import { searchResultFromCard } from "@/lib/catalog/mappers";
import type { Category, SearchResult } from "@/lib/types";

// Resolve a category slug → Turkish name. Prefers Supabase (full 233-category
// set), falls back to the static home set. `cache()` dedupes generateMetadata +
// the page's JSON-LD into one query per request.
export const getCategoryName = cache(async (slug: string): Promise<string | undefined> => {
  try {
    const supabase = createAnonClient();
    const { data } = await supabase
      .from("categories")
      .select("name")
      .eq("slug", slug)
      .maybeSingle();
    if (data?.name) return data.name as string;
  } catch {
    // fall through to static fallback
  }
  return HOME_CATEGORIES.find((c) => c.slug === slug)?.name;
});

export interface CategoryPageData {
  category: Category | null;
  subcategories: Category[];
  listings: SearchResult[];
}

// Server-side category + subcategories + listings so the page ships them in the
// INITIAL HTML (was client-only fetch). Category/subcategories come from
// Supabase (anon + RLS); listings from the DynamoDB catalog (same browseByCategory
// the /api/catalog/browse route uses). Each leg degrades independently so a
// single failure never blanks the page. `cache()` dedupes generateMetadata's
// name lookup is separate (getCategoryName); this loader is the page's one call.
export const getCategoryPageData = cache(async (slug: string): Promise<CategoryPageData> => {
  let category: Category | null = null;
  let subcategories: Category[] = [];
  try {
    const supabase = createAnonClient();
    const { data: cat } = await supabase
      .from("categories")
      .select("*")
      .eq("slug", slug)
      .maybeSingle();
    category = (cat as Category | null) ?? null;
    if (category) {
      const { data: subs } = await supabase
        .from("categories")
        .select("*")
        .eq("parent_id", category.id)
        .order("sort_order");
      subcategories = (subs as Category[] | null) ?? [];
    }
  } catch {
    // category/subcategory lookup failed — fall through with what we have.
  }

  let listings: SearchResult[] = [];
  try {
    const { items } = await catalog.browseByCategory(slug, 48);
    listings = items.map(searchResultFromCard);
  } catch {
    listings = [];
  }

  return { category, subcategories, listings };
});
