import { cache } from "react";
import { createAnonClient } from "@/lib/supabase/anon";
import * as catalog from "@/lib/catalog/dynamodb";
import { searchResultFromCard } from "@/lib/catalog/mappers";
import type { Category, SearchResult } from "@/lib/types";

// City landing pages are a BUSINESS surface only — products and brands are
// non-geographic, so the city dimension is meaningless for them (the catalog's
// GSI2-city index holds only geo-coded business listings). Loaders here resolve
// the city, the business-only category set, and city/city×category listings,
// each leg degrading independently. All cached per request.

export interface CityRef {
  code: string;
  name: string;
  slug: string;
}

/** Resolve a city slug → {code, name, slug}, or null if unknown. */
export const getCity = cache(async (slug: string): Promise<CityRef | null> => {
  try {
    const supabase = createAnonClient();
    const { data } = await supabase
      .from("cities")
      .select("code, name, slug")
      .eq("slug", slug)
      .maybeSingle();
    if (!data) return null;
    return { code: data.code as string, name: data.name as string, slug: data.slug as string };
  } catch {
    return null;
  }
});

export interface CityPageData {
  city: CityRef | null;
  /** Top-level business categories — internal links to /sehir/<city>/<category>. */
  categories: Category[];
  /** Sample of businesses in the city (across categories). */
  listings: SearchResult[];
}

export const getCityPageData = cache(async (citySlug: string): Promise<CityPageData> => {
  const city = await getCity(citySlug);
  if (!city) return { city: null, categories: [], listings: [] };

  let categories: Category[] = [];
  try {
    const supabase = createAnonClient();
    const { data } = await supabase
      .from("categories")
      .select("*")
      .contains("allowed_types", ["business"]) // TEXT[] containment (PostgREST cs)
      .is("parent_id", null)
      .order("sort_order");
    categories = (data as Category[] | null) ?? [];
  } catch {
    categories = [];
  }

  let listings: SearchResult[] = [];
  try {
    const { items } = await catalog.browseByCity(city.code, 24);
    listings = items.filter((c) => c.entityType === "business").map(searchResultFromCard);
  } catch {
    listings = [];
  }

  return { city, categories, listings };
});

export interface CityCategoryRef {
  slug: string;
  name: string;
  /** True when the category accepts businesses — the gate for a city page. */
  isBusiness: boolean;
}

export interface CityCategoryPageData {
  city: CityRef | null;
  category: CityCategoryRef | null;
  listings: SearchResult[];
}

export const getCityCategoryPageData = cache(
  async (citySlug: string, categorySlug: string): Promise<CityCategoryPageData> => {
    const city = await getCity(citySlug);

    let category: CityCategoryRef | null = null;
    try {
      const supabase = createAnonClient();
      const { data } = await supabase
        .from("categories")
        .select("name, allowed_types")
        .eq("slug", categorySlug)
        .maybeSingle();
      if (data) {
        const types = (data.allowed_types as string[] | null) ?? [];
        category = {
          slug: categorySlug,
          name: data.name as string,
          isBusiness: Array.isArray(types) && types.includes("business"),
        };
      }
    } catch {
      category = null;
    }

    let listings: SearchResult[] = [];
    if (city && category?.isBusiness) {
      try {
        const { items } = await catalog.browseByCityCategory(city.code, categorySlug, 48);
        listings = items.filter((c) => c.entityType === "business").map(searchResultFromCard);
      } catch {
        listings = [];
      }
    }

    return { city, category, listings };
  },
);
