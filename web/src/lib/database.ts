import { createClient } from "./supabase/client";
import type {
  UserProfile,
  ListingStats,
  City,
  District,
  Category,
  AdminStats,
  SearchResult,
  SearchSuggestion,
  Listing,
  ListingPhoto,
} from "./types";
import { PUBLIC_FACT_STATUSES } from "./types";
import { ALERT_CATEGORIES } from "./facts/factStats";

// Brand row for the homepage "popular brands" rail.
export interface PopularBrandCard {
  id: string;
  slug: string;
  name: string;
  product_count: number;
  average_rating: number;
  total_reviews: number;
  primary_photo_url?: string;
}

export interface AdminOwnershipOverride {
  id: string;
  child_cid: string;
  parent_cid: string;
  edge_kind: string;
  proportion: number | null;
  valid_from: string | null;
  valid_to: string | null;
  rank: string;
  active: boolean;
  note: string | null;
  created_at: string;
  created_by: string | null;
  updated_by: string | null;
}

function getClient() {
  return createClient();
}

// PostgREST embeds `fact_sources` as an array; flatten to a single `source`
// object (or null) so fact components can read provenance uniformly. Rows with
// no embedded `fact_sources` key are returned untouched.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function flattenFactSource(row: any): any {
  if (!row || !("fact_sources" in row)) return row;
  const { fact_sources, ...rest } = row;
  const first = Array.isArray(fact_sources) ? fact_sources[0] : fact_sources;
  return { ...rest, source: first ?? null };
}

// Embed string reused across fact queries to pull provenance alongside the fact.
const FACT_SOURCE_EMBED = "fact_sources(source, source_url)";

// Public business-owner reply (one-per-item, UNIQUE review_id/fact_id). Mirrors
// the mobile embed so consumers see the business's public response. PostgREST
// returns it as a one-element array (or object); flatten to `ownerResponse`.
// Exported so server-side SSR paths (listingData.ts) can reuse the same embed
// strings and flattener without duplicating logic.
export const REVIEW_RESPONSE_EMBED = "owner_response:review_responses!review_responses_review_id_fkey(content)";
export const FACT_RESPONSE_EMBED = "owner_response:fact_responses!fact_responses_fact_id_fkey(content)";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function flattenOwnerResponse(row: any): any {
  if (!row || !("owner_response" in row)) return row;
  const { owner_response, ...rest } = row;
  const first = Array.isArray(owner_response) ? owner_response[0] : owner_response;
  return { ...rest, ownerResponse: first?.content ?? null };
}

export class DatabaseService {
  // === Reference Data ===

  static async getCities(): Promise<City[]> {
    const supabase = getClient();
    const { data, error } = await supabase.from("cities").select("*").order("name");
    if (error) throw error;
    return data || [];
  }

  static async getDistricts(cityCode?: string): Promise<District[]> {
    const supabase = getClient();
    let query = supabase.from("districts").select("*").order("name");
    if (cityCode) query = query.eq("city_code", cityCode);
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  static async getCategories(parentId?: string | null): Promise<Category[]> {
    const supabase = getClient();
    let query = supabase.from("categories").select("*").order("sort_order");
    if (parentId === null) query = query.is("parent_id", null);
    else if (parentId) query = query.eq("parent_id", parentId);
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  static async getCategoryTree() {
    const supabase = getClient();
    const { data, error } = await supabase.rpc("get_category_tree");
    if (error) throw error;
    return data || [];
  }

  // Categories for an entity type (matches mobile DatabaseService.getCategoriesForType).
  static async getCategoriesForType(entityType: string, parentOnly = false) {
    const supabase = getClient();
    const { data, error } = await supabase.rpc("get_categories_for_type", {
      p_entity_type: entityType,
      p_parent_only: parentOnly,
    });
    if (error) throw error;
    return data || [];
  }

  // === User ===

  static async getUserProfile(userId: string): Promise<UserProfile | null> {
    const supabase = getClient();
    const { data, error } = await supabase.rpc("get_user_profile", { p_user_id: userId });
    if (error) throw error;
    return data?.[0] || null;
  }

  static async getUserByUsername(username: string) {
    const supabase = getClient();
    // Only the anon-readable columns (users_select_hardening revokes the rest from
    // anon) — this runs on the PUBLIC profile page for guests, so `select("*")`
    // would 403 on the revoked columns. Callers only need `id` here anyway.
    const { data, error } = await supabase.from("users")
      .select("id, username, display_name, avatar_url, reputation_score, credibility_level")
      .eq("username", username).single();
    if (error && error.code !== "PGRST116") throw error;
    return data;
  }

  // === Search ===

  static async searchListings(params: {
    query?: string; entityType?: string; classification?: string;
    cityCode?: string; categorySlug?: string; parentId?: string;
    minRating?: number; hasReviews?: boolean; limit?: number; offset?: number;
  }): Promise<SearchResult[]> {
    // Served by the server-side route handler (AWS SDK stays off the client).
    // classification / parentId / minRating / hasReviews are not supported by
    // the proxy and are ignored.
    const res = await fetch("/api/catalog/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: params.query,
        cityCode: params.cityCode,
        entityType: params.entityType,
        categorySlug: params.categorySlug,
        limit: params.limit,
        offset: params.offset,
      }),
    });
    if (!res.ok) return [];
    return res.json();
  }

  static async getSearchSuggestions(query: string, limit = 10): Promise<SearchSuggestion[]> {
    // Served by the server-side route handler (was direct search proxy).
    const res = await fetch("/api/catalog/suggest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, limit }),
    });
    if (!res.ok) return [];
    return res.json();
  }

  static async browseCategory(params: {
    categorySlug: string; entityType?: string; classification?: string;
    cityCode?: string; minRating?: number; sortBy?: string; limit?: number; offset?: number;
  }): Promise<SearchResult[]> {
    // Served by the server-side route handler (was direct DynamoDB catalog). The
    // catalog layer has no offset/sortBy/entityType/classification/minRating
    // filters, so those params are ignored (results come pre-sorted by rating).
    const res = await fetch("/api/catalog/browse", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        categorySlug: params.categorySlug,
        cityCode: params.cityCode,
        limit: params.limit,
      }),
    });
    if (!res.ok) return [];
    return res.json();
  }

  // === Listing Detail ===

  static async getListing(listingId: string): Promise<Listing> {
    // Served by the server-side route handler (was direct DynamoDB catalog).
    // Preserves the old contract: throws when the listing isn't found.
    const res = await fetch(`/api/catalog/listing/${listingId}`);
    if (res.status === 404) throw new Error(`Listing not found: ${listingId}`);
    const listing = await res.json();
    if (!listing) throw new Error(`Listing not found: ${listingId}`);
    return listing;
  }

  static async getListingStats(listingId: string): Promise<ListingStats | null> {
    const supabase = getClient();
    const { data, error } = await supabase.rpc("get_listing_stats", { p_listing_id: listingId });
    if (error) throw error;
    return data?.[0] || null;
  }

  static async getListingFacts(listingId: string, limit = 10) {
    const supabase = getClient();
    const { data, error } = await supabase.from("facts")
      .select(`*, user:users!facts_user_id_fkey(username, reputation_score, credibility_level), ${FACT_SOURCE_EMBED}, ${FACT_RESPONSE_EMBED}`)
      .eq("listing_id", listingId).eq("is_flagged", false)
      .in("verification_status", PUBLIC_FACT_STATUSES)
      .order("created_at", { ascending: false }).limit(limit);
    if (error) throw error;
    return (data || []).map(flattenFactSource).map(flattenOwnerResponse);
  }

  static async getListingReviews(listingId: string, limit = 10) {
    const supabase = getClient();
    const { data, error } = await supabase.from("reviews")
      .select(`*, user:users!reviews_user_id_fkey(username, reputation_score, credibility_level), ${REVIEW_RESPONSE_EMBED}`)
      .eq("listing_id", listingId).eq("is_flagged", false)
      .order("created_at", { ascending: false }).limit(limit);
    if (error) throw error;
    return (data || []).map(flattenOwnerResponse);
  }

  // Active storefront photos for the hero (Panoramax hotlinks + user/owner R2).
  // RLS gates status='active'; the explicit filter mirrors the SSR read. Errors
  // degrade to [] so the hero falls back to the DynamoDB serving url.
  static async getListingPhotos(listingId: string): Promise<ListingPhoto[]> {
    const supabase = getClient();
    const { data, error } = await supabase.from("listing_photos")
      .select("id, listing_id, url, source, attribution, is_primary, status")
      .eq("listing_id", listingId).eq("status", "active")
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false }).limit(20);
    if (error) throw error;
    return (data as ListingPhoto[]) || [];
  }

  // ─── Storefront (listing) photo WRITE + MODERATION ──────────────────
  // Read/render lives in listingPhotos.ts + getListingPhotos above (Handoff D).
  // These add the Layer-B upload/manage/queue path (Handoff C).

  // Owner uploads storefront photos from /panel into the listing-photos bucket
  // and indexes them in listing_photos. source='owner'; the /panel route already
  // gates to verified owners, so listing_photo_moderation's source gate leaves
  // these at status='active'. is_primary is intentionally NOT set on insert —
  // idx_listing_photos_primary is UNIQUE WHERE is_primary=true and Handoff A's
  // bulk run may also claim primary (audit S1); a dedicated "set primary" action
  // arbitrates that separately. Best-effort per file (mirrors uploadReviewPhotos).
  static async uploadListingPhotos(
    listingId: string,
    files: File[],
    uploadedBy: string,
    source: "owner" | "user" = "owner",
    startOrder = 0,
  ): Promise<void> {
    const supabase = getClient();
    for (let i = 0; i < files.length; i++) {
      try {
        const file = files[i];
        const ext = file.name.split(".").pop()?.toLowerCase() || "webp";
        const path = `listings/${listingId}/${Date.now()}-${i}.${ext}`;
        const { error: upError } = await supabase.storage
          .from("listing-photos")
          .upload(path, file, { contentType: file.type || "image/webp", upsert: false });
        if (upError) throw upError;
        const { data: pub } = supabase.storage.from("listing-photos").getPublicUrl(path);
        const { error } = await supabase.from("listing_photos")
          .insert({ listing_id: listingId, url: pub.publicUrl, uploaded_by: uploadedBy, source, sort_order: startOrder + i });
        if (error) throw error;
      } catch (e) {
        console.error(`Failed to upload listing photo ${i + 1}:`, e);
      }
    }
  }

  // Every photo of a listing the caller manages — ANY status — so the owner sees
  // pending/rejected moderation state in /panel. RLS (listing_photos_select_manager
  // in more_fixes.sql + select_author) returns all rows to the listing's manager;
  // a non-manager gets only active/own, so this is safe to call unfiltered.
  static async getListingPhotosForOwner(listingId: string): Promise<ListingPhoto[]> {
    const supabase = getClient();
    const { data, error } = await supabase.from("listing_photos")
      .select("id, listing_id, url, source, attribution, is_primary, status")
      .eq("listing_id", listingId)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    return (data as ListingPhoto[]) || [];
  }

  // Remove a storefront photo: delete the storage object (best-effort) then the row.
  // RLS pins the delete to the uploader/manager; a missing object never blocks the row.
  static async deleteListingPhoto(photo: { id: string; url: string }): Promise<void> {
    const supabase = getClient();
    const path = DatabaseService.storagePathFromPublicUrl(photo.url, "listing-photos");
    if (path) {
      const { error: rmError } = await supabase.storage.from("listing-photos").remove([path]);
      if (rmError) console.warn("listing photo storage remove failed:", rmError.message);
    }
    const { error } = await supabase.from("listing_photos").delete().eq("id", photo.id);
    if (error) throw error;
  }

  // Admin: pending storefront photos awaiting moderation (newest first), joined
  // to the parent listing name for the /yonetim/fotolar triage table. RLS's
  // admin branch (listing_photos_select_author) returns pending rows to admins.
  static async getPendingListingPhotos(limit = 50, offset = 0): Promise<Record<string, unknown>[]> {
    const supabase = getClient();
    const { data, error } = await supabase.from("listing_photos")
      .select("id, listing_id, url, source, status, is_primary, created_at, uploaded_by, listing:listings!listing_photos_listing_id_fkey(id, name)")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  // Admin approve/reject for a storefront (listing) photo.
  //
  // APPROVE goes through the server route /api/admin/listing-photos/approve: a
  // Supabase-hosted upload is copied to R2 (server-only secrets) and its url is
  // repointed atomically — that rehost CANNOT run in the browser. REJECT stays a
  // direct client call: the is_admin-guarded decide_listing_photo RPC flips status,
  // then we best-effort purge the storage object (a rejected photo is never shown
  // again, so its bytes are pure cost/KVKK exposure; the admin storage DELETE policy
  // in listing_photo_rehost.sql makes the purge effective for a non-owner admin).
  // Panoramax rows carry an external hotlink URL → path derivation returns null and
  // the remove is skipped.
  static async decideListingPhoto(photo: { id: string; url: string }, status: "active" | "rejected") {
    if (status === "active") {
      const res = await fetch("/api/admin/listing-photos/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: photo.id }),
      });
      if (!res.ok) throw new Error(`approve failed: ${res.status}`);
      return;
    }
    const supabase = getClient();
    const { error } = await supabase.rpc("decide_listing_photo", { p_photo: photo.id, p_status: status });
    if (error) throw error;
    const path = DatabaseService.storagePathFromPublicUrl(photo.url, "listing-photos");
    if (path) {
      const { error: rmError } = await supabase.storage.from("listing-photos").remove([path]);
      if (rmError) console.warn("listing photo storage remove failed:", rmError.message);
    }
  }

  // Admin: pending review photos awaiting moderation (newest first). review_photos
  // has no direct listing/uploader column, so we embed the parent review to recover
  // the listing name for the /yonetim/yorum-fotolari triage table. RLS's admin branch
  // (review_photos_select_authed TO authenticated → is_admin) returns pending rows to admins.
  static async getPendingReviewPhotos(limit = 50, offset = 0): Promise<Record<string, unknown>[]> {
    const supabase = getClient();
    const { data, error } = await supabase.from("review_photos")
      .select("id, review_id, url, source, status, created_at, review:reviews(id, listing_id, listings(id, name))")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  // Admin approve/reject via the is_admin-guarded decide_review_photo RPC
  // (review_photo_moderation.sql). On reject we also best-effort purge the storage
  // object — a rejected photo is never shown again, so keeping the bytes is pure
  // cost/KVKK exposure. A missing/renamed object never blocks the status write.
  static async decideReviewPhoto(photo: { id: string; url: string }, status: "active" | "rejected") {
    const supabase = getClient();
    const { error } = await supabase.rpc("decide_review_photo", { p_photo: photo.id, p_status: status });
    if (error) throw error;
    if (status === "rejected") {
      const path = DatabaseService.storagePathFromPublicUrl(photo.url, "review-photos");
      if (path) {
        const { error: rmError } = await supabase.storage.from("review-photos").remove([path]);
        if (rmError) console.warn("review photo storage remove failed:", rmError.message);
      }
    }
  }

  static async getPendingReviewPhotoCount(): Promise<number> {
    const supabase = getClient();
    const { count, error } = await supabase.from("review_photos")
      .select("id", { count: "exact", head: true }).eq("status", "pending");
    if (error) return 0;
    return count ?? 0;
  }

  // === Consumer Actions ===

  static async submitReview(params: { listingId: string; rating: number; title?: string; content: string }) {
    const supabase = getClient();
    // RLS requires auth.uid() = user_id and the column has no default, so set it
    // explicitly rather than relying on RLS to backfill (matches mobile).
    const { data: { session } } = await supabase.auth.getSession();
    const { data, error } = await supabase.from("reviews")
      .insert({ listing_id: params.listingId, rating: params.rating, title: params.title, content: params.content, user_id: session?.user?.id })
      .select().single();
    if (error) throw error;
    return data;
  }

  static async submitFact(params: { listingId: string; statement: string; category: string; truthGuarantee?: boolean; evidenceUrl?: string }) {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    const row: Record<string, unknown> = {
      listing_id: params.listingId, statement: params.statement, category: params.category,
      truth_guarantee: params.truthGuarantee ?? true, verification_status: "pending", user_id: session?.user?.id,
    };
    // undefined = form doesn't manage evidence; empty string = user left it blank.
    if (params.evidenceUrl !== undefined) row.evidence_url = params.evidenceUrl.trim() || null;
    const { data, error } = await supabase.from("facts").insert(row).select().single();
    if (error) throw error;
    return data;
  }

  // Author-edit a review. RLS reviews_update_own pins to the owner; the edit-lock
  // trigger rejects edits after the first vote (surfaced as a 'review_locked: …'
  // error). edited_at is stamped server-side (set_review_edited_at trigger).
  static async updateReview(id: string, params: { rating: number; content: string; title?: string | null }) {
    const supabase = getClient();
    // title is sent as-is: pass null (not undefined) to CLEAR a previously-set
    // title — undefined would be dropped from the JSON and leave the old value.
    const { data, error } = await supabase.from("reviews")
      .update({ rating: params.rating, content: params.content, title: params.title ?? null })
      .eq("id", id).select().single();
    if (error) throw error;
    return data;
  }

  // Author-edit a fact. RLS facts_update_own pins to the owner; the edit-lock
  // trigger rejects edits once non-pending or voted ('fact_locked: …').
  static async updateFact(id: string, params: { statement: string; category: string; evidenceUrl?: string }) {
    const supabase = getClient();
    const patch: Record<string, unknown> = { statement: params.statement, category: params.category };
    // undefined = caller doesn't manage evidence; empty string = user cleared it.
    if (params.evidenceUrl !== undefined) patch.evidence_url = params.evidenceUrl.trim() || null;
    const { data, error } = await supabase.from("facts")
      .update(patch).eq("id", id).select().single();
    if (error) throw error;
    return data;
  }

  static async voteOnReview(reviewId: string, voteType: "helpful" | "not_helpful") {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    const { data, error } = await supabase.from("review_votes")
      .upsert({ review_id: reviewId, vote_type: voteType, user_id: session?.user?.id }, { onConflict: "review_id,user_id" })
      .select().single();
    if (error) throw error;
    return data;
  }

  static async voteOnFact(factId: string, voteType: "helpful" | "not_helpful") {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    const { data, error } = await supabase.from("fact_votes")
      .upsert({ fact_id: factId, vote_type: voteType, user_id: session?.user?.id }, { onConflict: "fact_id,user_id" })
      .select().single();
    if (error) throw error;
    return data;
  }

  static async deleteReviewVote(reviewId: string) {
    const supabase = getClient();
    const { error } = await supabase.from("review_votes").delete().eq("review_id", reviewId);
    if (error) throw error;
  }

  static async deleteFactVote(factId: string) {
    const supabase = getClient();
    const { error } = await supabase.from("fact_votes").delete().eq("fact_id", factId);
    if (error) throw error;
  }

  // Community fact check (verify/dispute/needs_evidence) — matches mobile.
  // One vote per user per fact (upserts on fact_id,user_id). RLS sets the row owner.
  static async submitFactCheck(params: {
    factId: string;
    vote: "verify" | "dispute" | "needs_evidence";
    comment?: string;
    evidenceUrl?: string;
  }) {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    const payload: Record<string, unknown> = { fact_id: params.factId, vote: params.vote, user_id: session?.user?.id };
    if (params.comment !== undefined) payload.comment = params.comment;
    if (params.evidenceUrl !== undefined) payload.evidence_url = params.evidenceUrl;
    const { data, error } = await supabase.from("fact_checks")
      .upsert(payload, { onConflict: "fact_id,user_id" })
      .select().single();
    if (error) throw error;
    return data;
  }

  // === Homepage ===

  static async getTrendingListings(limit = 5): Promise<Listing[]> {
    // Real trending: the server route ranks listing ids via the Supabase
    // engagement RPC (get_trending_listings) and hydrates cards from the
    // DynamoDB catalog, falling back to recently-added-with-reviews on a fresh
    // catalog. Mirrors mobile DatabaseService.getTrendingListings.
    const res = await fetch(`/api/catalog/trending?limit=${limit}`);
    if (!res.ok) return [];
    return res.json();
  }

  static async getRecentlyAddedListings(limit = 5): Promise<Listing[]> {
    // Served by the server-side route handler (was direct DynamoDB catalog).
    const res = await fetch(`/api/catalog/recent?type=business&limit=${limit}`);
    if (!res.ok) return [];
    return res.json();
  }

  // Businesses near a coordinate, ascending distance. Backs the location-gated
  // homepage rail. Goes through the server route (search proxy is Node-only).
  static async searchNearby(p: {
    latitude: number;
    longitude: number;
    radiusKm?: number;
    limit?: number;
  }): Promise<Listing[]> {
    const res = await fetch("/api/catalog/nearby", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lat: p.latitude,
        lng: p.longitude,
        radiusKm: p.radiusKm,
        limit: p.limit,
      }),
    });
    if (!res.ok) return [];
    // RAW camelCase NearbyResult[] from the proxy — map to the snake_case
    // Listing fields the cards read.
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    return rows.map(
      (r) =>
        ({
          id: r.id,
          slug: r.id,
          name: r.name,
          entity_type: r.entityType,
          status: "active",
          city_code: r.cityCode,
          latitude: r.latitude,
          longitude: r.longitude,
          average_rating: r.rating ?? 0,
          total_reviews: r.totalReviews ?? 0,
          primary_photo_url: r.photoUrl,
          created_by: "",
          created_at: "",
          updated_at: "",
        }) as unknown as Listing,
    );
  }

  // Brands ranked by product count (then engagement) for the homepage rail.
  // Self-hides upstream when the catalog has no brands with products yet.
  static async getPopularBrands(limit = 8): Promise<PopularBrandCard[]> {
    const res = await fetch(`/api/catalog/popular-brands?limit=${limit}`);
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    return rows.map((b) => {
      const photos = (b.photos as Array<{ url: string; primary?: boolean }>) ?? [];
      return {
        id: b.id as string,
        slug: b.slug as string,
        name: b.name as string,
        product_count: (b.productCount as number) ?? 0,
        average_rating: (b.rating as number) ?? 0,
        total_reviews: (b.totalReviews as number) ?? 0,
        primary_photo_url: photos.find((p) => p.primary)?.url ?? photos[0]?.url,
      };
    });
  }

  static async getRecentVerifiedFacts(limit = 5) {
    const supabase = getClient();
    const { data, error } = await supabase.from("facts")
      .select(`*, user:users!facts_user_id_fkey(username, reputation_score, credibility_level), listing:listings!facts_listing_id_fkey(name, slug), ${FACT_SOURCE_EMBED}`)
      .eq("verification_status", "verified").eq("is_flagged", false)
      .order("created_at", { ascending: false }).limit(limit);
    if (error) throw error;
    return (data || []).map(flattenFactSource);
  }

  static async getDisputedFacts(limit = 5) {
    const supabase = getClient();
    const { data, error } = await supabase.from("facts")
      .select(`*, user:users!facts_user_id_fkey(username, reputation_score, credibility_level), listing:listings!facts_listing_id_fkey(name, slug), ${FACT_SOURCE_EMBED}`)
      .eq("verification_status", "disputed").eq("is_flagged", false)
      .order("created_at", { ascending: false }).limit(limit);
    if (error) throw error;
    return (data || []).map(flattenFactSource);
  }

  static async getFactCheckTallies(factIds: string[]): Promise<Record<string, { verify: number; dispute: number }>> {
    if (factIds.length === 0) return {};
    const supabase = getClient();
    const { data, error } = await supabase.from("fact_checks")
      .select("fact_id, vote").in("fact_id", factIds);
    if (error) throw error;
    const out: Record<string, { verify: number; dispute: number }> = {};
    for (const row of (data || []) as Array<{ fact_id: string; vote: string }>) {
      const cur = out[row.fact_id] ?? { verify: 0, dispute: 0 };
      if (row.vote === "verify") cur.verify += 1;
      else if (row.vote === "dispute") cur.dispute += 1;
      out[row.fact_id] = cur;
    }
    return out;
  }

  static async getListingsFactCounts(listingIds: string[]) {
    if (listingIds.length === 0) return [];
    const supabase = getClient();
    const { data, error } = await supabase.from("facts")
      .select("listing_id, category, verification_status")
      .in("listing_id", listingIds).eq("is_flagged", false);
    if (error) throw error;
    return (data || []) as Array<{ listing_id: string; category: string; verification_status: string }>;
  }

  // Full-width home "safety alerts" band: verified harm-facts (safety + health),
  // newest-first. Tağşiş (ministry safety facts) are the bulk today, but the band
  // is framed by severity, not source, so it stays fed when the ministry feed is
  // quiet. Freshness tiering ("new" vs "ongoing") is applied client-side.
  static async getSafetyAlerts(limit = 6) {
    const supabase = getClient();
    const { data, error } = await supabase.from("facts")
      .select(`*, listing:listings!facts_listing_id_fkey(name, slug), ${FACT_SOURCE_EMBED}`)
      .in("category", ALERT_CATEGORIES as unknown as string[])
      .eq("verification_status", "verified").eq("is_flagged", false)
      .order("created_at", { ascending: false }).limit(limit);
    if (error) throw error;
    return (data || []).map(flattenFactSource);
  }

  // === User Activity ===

  static async getUserReviews(userId: string, limit = 20) {
    const supabase = getClient();
    // review_votes(count) drives the edit-lock gate (locked once any vote exists).
    const { data, error } = await supabase.from("reviews")
      .select("*, listing:listings!reviews_listing_id_fkey(name, slug), review_votes(count)")
      .eq("user_id", userId).order("created_at", { ascending: false }).limit(limit);
    if (error) throw error;
    return data || [];
  }

  static async getUserFacts(userId: string, limit = 20) {
    const supabase = getClient();
    // fact_checks/fact_votes counts + verification_status drive the edit-lock gate.
    const { data, error } = await supabase.from("facts")
      .select("*, listing:listings!facts_listing_id_fkey(name, slug), fact_checks(count), fact_votes(count)")
      .eq("user_id", userId).order("created_at", { ascending: false }).limit(limit);
    if (error) throw error;
    return data || [];
  }

  // Single review/fact by id, for prefilling the edit form (entered by URL). The
  // lock embeds ride along so the form can re-check the edit-lock on load. RLS
  // allows the author to read their own row.
  static async getReview(id: string) {
    const supabase = getClient();
    const { data, error } = await supabase.from("reviews")
      .select("*, review_votes(count)").eq("id", id).single();
    if (error && error.code !== "PGRST116") throw error;
    return data;
  }

  static async getFact(id: string) {
    const supabase = getClient();
    const { data, error } = await supabase.from("facts")
      .select("*, fact_checks(count), fact_votes(count)").eq("id", id).single();
    if (error && error.code !== "PGRST116") throw error;
    return data;
  }

  static async deleteReview(reviewId: string) {
    const supabase = getClient();
    // Remove the review's photo objects from Storage FIRST. The review_photos rows
    // cascade when the review is deleted, but the storage objects would orphan
    // (recurring cost + a KVKK-erasure gap), so orchestrate their removal via the
    // Storage API. Best-effort — a storage hiccup must never block the delete.
    // Mirrors mobile deleteReview.
    try {
      const photos = await DatabaseService.getReviewPhotos(reviewId);
      const paths = photos
        .map((p) => DatabaseService.storagePathFromPublicUrl(p.url, "review-photos"))
        .filter((p): p is string => !!p);
      if (paths.length > 0) {
        const { error: rmError } = await supabase.storage.from("review-photos").remove(paths);
        if (rmError) console.warn("review photo storage cleanup failed:", rmError.message);
      }
    } catch (e) {
      console.warn("review photo storage cleanup skipped:", e);
    }

    const { error } = await supabase.from("reviews").delete().eq("id", reviewId);
    if (error) throw error;
  }

  // ─── Review Photos (Supabase Storage — mirrors mobile) ───────────

  // Upload picked files into the review-photos bucket and index them in
  // review_photos. startOrder keeps sort_order contiguous when appending after
  // survivors on an edit. Best-effort per file (mirrors mobile): one bad upload
  // doesn't drop the rest.
  static async uploadReviewPhotos(reviewId: string, files: File[], startOrder = 0): Promise<void> {
    const supabase = getClient();
    for (let i = 0; i < files.length; i++) {
      try {
        const file = files[i];
        const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
        // index in the name avoids same-millisecond collisions within one batch.
        const path = `reviews/${reviewId}/${Date.now()}-${i}.${ext}`;
        const { error: upError } = await supabase.storage
          .from("review-photos")
          .upload(path, file, { contentType: file.type || "image/jpeg", upsert: false });
        if (upError) throw upError;
        const { data: pub } = supabase.storage.from("review-photos").getPublicUrl(path);
        const { error } = await supabase.from("review_photos")
          .insert({ review_id: reviewId, url: pub.publicUrl, sort_order: startOrder + i });
        if (error) throw error;
      } catch (e) {
        console.error(`Failed to upload review photo ${i + 1}:`, e);
      }
    }
  }

  // Existing photos for a review (edit flow). RLS review_photos_select_authed
  // (own-review branch) makes the author's own pending/active photos readable;
  // ordering matches how they were uploaded.
  static async getReviewPhotos(reviewId: string): Promise<{ id: string; url: string }[]> {
    const supabase = getClient();
    const { data, error } = await supabase.from("review_photos")
      .select("id, url").eq("review_id", reviewId).order("sort_order", { ascending: true });
    if (error) throw error;
    return data || [];
  }

  // Remove a review photo: delete the storage object (best-effort) then the row.
  // RLS review_photos_delete_author pins the delete to the review's author.
  static async deleteReviewPhoto(photo: { id: string; url: string }): Promise<void> {
    const supabase = getClient();
    const path = DatabaseService.storagePathFromPublicUrl(photo.url, "review-photos");
    if (path) {
      const { error: rmError } = await supabase.storage.from("review-photos").remove([path]);
      // A missing/renamed object shouldn't block removing the DB row.
      if (rmError) console.warn("review photo storage remove failed:", rmError.message);
    }
    const { error } = await supabase.from("review_photos").delete().eq("id", photo.id);
    if (error) throw error;
  }

  // Public Storage URLs look like `.../object/public/<bucket>/<path>`. Recover the
  // in-bucket <path> for storage.remove(); returns null for a non-matching URL.
  private static storagePathFromPublicUrl(url: string, bucket: string): string | null {
    const marker = `/object/public/${bucket}/`;
    const i = url.indexOf(marker);
    return i >= 0 ? decodeURIComponent(url.slice(i + marker.length)) : null;
  }

  static async deleteFact(factId: string) {
    const supabase = getClient();
    const { error } = await supabase.from("facts").delete().eq("id", factId);
    if (error) throw error;
  }

  // === Claim Submit Flow ===

  // File a pending ownership claim for the current user. Any authenticated user
  // may do this (they become a business_owner only when an admin verifies it).
  // Returns the new claim id so a document can be uploaded into its folder.
  static async createClaim(params: {
    listingId: string; userId: string; role: string; verificationMethod: string;
    taxNumber: string; consentAt: string;
    capturedLat?: number; capturedLng?: number; livenessNonce?: string;
  }) {
    const supabase = getClient();
    const { data, error } = await supabase.from("listing_claims").insert({
      listing_id: params.listingId, user_id: params.userId, role: params.role, status: "pending",
      verification_method: params.verificationMethod, tax_number: params.taxNumber, consent_at: params.consentAt,
      captured_lat: params.capturedLat ?? null, captured_lng: params.capturedLng ?? null,
      liveness_nonce: params.livenessNonce ?? null,
    }).select("id").single();
    if (error) throw error;
    return data.id as string;
  }

  // TEST/FIXTURE USE ONLY — live web claim flow is video-only (see MobileHandoff)
  // Upload a verification document into the PRIVATE bilinc-verification bucket,
  // folder convention <userId>/<claimId>/<file>, then store the path (NOT a
  // public URL) on the claim. The bucket has no public-read policy.
  static async uploadVerificationDoc(userId: string, claimId: string, file: File) {
    const supabase = getClient();
    const ext = file.name.split(".").pop()?.toLowerCase() || "bin";
    const path = `${userId}/${claimId}/belge.${ext}`;
    const { error: upErr } = await supabase.storage
      .from("bilinc-verification")
      .upload(path, file, { upsert: true, contentType: file.type });
    if (upErr) throw upErr;
    const { error } = await supabase.from("listing_claims")
      .update({ verification_document_url: path }).eq("id", claimId);
    if (error) throw error;
    return path;
  }

  // A user's own non-verified claims (pending/rejected/etc.) so they can see status.
  static async getMyClaims(userId: string) {
    const supabase = getClient();
    const { data, error } = await supabase.from("listing_claims")
      .select("*, listing:listings!listing_claims_listing_id_fkey(id, name, slug)")
      .eq("user_id", userId).neq("status", "verified")
      .order("requested_at", { ascending: false });
    if (error) throw error;
    return data || [];
  }

  // Short-TTL signed URL for an admin to view a private verification document.
  static async getSignedVerificationUrl(path: string) {
    const supabase = getClient();
    const { data, error } = await supabase.storage
      .from("bilinc-verification").createSignedUrl(path, 60);
    if (error) throw error;
    return data.signedUrl;
  }

  // === Business Owner Methods ===

  static async getClaimedListings(userId: string) {
    const supabase = getClient();
    const { data, error } = await supabase.from("listing_claims")
      .select("*, listing:listings!listing_claims_listing_id_fkey(id, name, slug, entity_type, average_rating, total_reviews, city_code, status)")
      .eq("user_id", userId).eq("status", "verified");
    if (error) throw error;
    return data || [];
  }

  static async getListingReviewsForOwner(listingId: string, limit = 20, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("reviews")
      .select("*, user:users!reviews_user_id_fkey(username, credibility_level), response:review_responses!review_responses_review_id_fkey(*)")
      .eq("listing_id", listingId).order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  static async getListingFactsForOwner(listingId: string, limit = 20, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("facts")
      .select("*, user:users!facts_user_id_fkey(username, credibility_level), response:fact_responses!fact_responses_fact_id_fkey(*)")
      .eq("listing_id", listingId).order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  // One response per item (UNIQUE review_id / fact_id), so upsert to support
  // editing an existing reply (mirrors mobile submitReviewResponse). RLS
  // review_responses_update_own / fact_responses_update_own gates the UPDATE path.
  static async respondToReview(params: { reviewId: string; listingId: string; content: string; userId: string }) {
    const supabase = getClient();
    const { data, error } = await supabase.from("review_responses")
      .upsert(
        { review_id: params.reviewId, listing_id: params.listingId, content: params.content, user_id: params.userId, updated_at: new Date().toISOString() },
        { onConflict: "review_id" },
      )
      .select().single();
    if (error) throw error;
    return data;
  }

  static async respondToFact(params: { factId: string; listingId: string; content: string; userId: string }) {
    const supabase = getClient();
    const { data, error } = await supabase.from("fact_responses")
      .upsert(
        { fact_id: params.factId, listing_id: params.listingId, content: params.content, user_id: params.userId, updated_at: new Date().toISOString() },
        { onConflict: "fact_id" },
      )
      .select().single();
    if (error) throw error;
    return data;
  }

  static async getSubscription(userId: string) {
    const supabase = getClient();
    const { data, error } = await supabase.from("subscriptions")
      .select("*").eq("user_id", userId).eq("status", "active").single();
    if (error && error.code !== "PGRST116") throw error;
    return data;
  }

  // === Moderation: report content (Supabase) ===
  // Mirrors mobile DatabaseService.reportContent. RLS pins reporter_id to
  // auth.uid(); a unique index (reporter, content) rejects duplicate reports
  // with code 23505, which the UI maps to an "already reported" message.

  static async reportContent({
    contentType,
    contentId,
    reason,
    note,
  }: {
    contentType: "review" | "fact" | "listing_photo";
    contentId: string;
    reason: "spam" | "offensive" | "false_info" | "harassment" | "other";
    note?: string;
  }): Promise<void> {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase.from("content_reports").insert({
      reporter_id: session?.user?.id,
      content_type: contentType,
      content_id: contentId,
      reason,
      note: note?.trim() || null,
    });
    if (error) throw error;
  }

  // === Listing suggestions (report a missing business/product/brand) ===
  // The catalog is scraper-fed; this is the user-facing "you're missing X" door.
  // RLS pins suggested_by to auth.uid(); admins triage + approve via the
  // decide_suggestion() RPC, which creates the real listings row. Mirrors mobile.
  static async submitListingSuggestion({
    name,
    entityType,
    cityCode,
    categoryHint,
    note,
  }: {
    name: string;
    entityType: "business" | "product" | "brand";
    cityCode?: string | null;
    categoryHint?: string | null;
    note?: string | null;
  }): Promise<void> {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase.from("listing_suggestions").insert({
      suggested_by: session?.user?.id,
      name: name.trim(),
      entity_type: entityType,
      city_code: cityCode || null,
      category_hint: categoryHint?.trim() || null,
      note: note?.trim() || null,
    });
    if (error) throw error;
  }

  // === Moderation: block users (Supabase) ===
  // Mirrors mobile DatabaseService block methods. RLS pins blocker_id to
  // auth.uid(); content from blocked authors is filtered client-side.

  static async blockUser(blockedId: string): Promise<void> {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase.from("user_blocks").insert({
      blocker_id: session?.user?.id,
      blocked_id: blockedId,
    });
    if (error) throw error;
  }

  static async unblockUser(blockedId: string): Promise<void> {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase.from("user_blocks").delete()
      .eq("blocker_id", session?.user?.id).eq("blocked_id", blockedId);
    if (error) throw error;
  }

  // The ids the current user has blocked, for client-side UGC filtering.
  static async getBlockedUserIds(): Promise<string[]> {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return [];
    const { data, error } = await supabase.from("user_blocks")
      .select("blocked_id").eq("blocker_id", session.user.id);
    if (error) return [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data || []).map((r: any) => r.blocked_id);
  }

  // The full block list with usernames, for the "manage blocked users" screen.
  // Joins users via the blocked_id FK; authenticated SELECT sees username/
  // display_name (the column-grant hardening only restricts anon).
  static async getBlockedUsers(): Promise<
    { id: string; username: string; display_name: string | null }[]
  > {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return [];
    const { data, error } = await supabase.from("user_blocks")
      .select("blocked_id, blocked:users!user_blocks_blocked_id_fkey(username, display_name)")
      .eq("blocker_id", session.user.id)
      .order("created_at", { ascending: false });
    if (error) return [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data || []).map((r: any) => ({
      id: r.blocked_id,
      username: r.blocked?.username ?? "",
      display_name: r.blocked?.display_name ?? null,
    }));
  }

  // === Account Deletion (KVKK right-to-erasure + Apple 5.1.1(v) / Play) ===

  // Self-service account deletion. SECURITY DEFINER delete_account() derives the
  // target strictly from auth.uid(), so no id is passed. Purge the user's Storage
  // media FIRST (the RPC can't touch storage.objects).
  static async deleteAccount(): Promise<void> {
    const supabase = getClient();
    const { error } = await supabase.rpc("delete_account");
    if (error) throw error;
  }

  // KVKK erasure of the user's own uploaded media before delete_account. Direct
  // DELETE on storage.objects is blocked by Supabase (SQLSTATE 42501) and only the
  // Storage API removes the underlying blob — so erasure happens here. Best-effort:
  // attempt every prefix, never let a storage failure block deletion. Mirrors mobile.
  static async purgeMyStorage(): Promise<void> {
    const supabase = getClient();
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) return;
    // Verification media: bilinc-verification/<uid>/<claimId>/<file>
    await this.removeStoragePrefix("bilinc-verification", uid);
    // Review photos: review-photos/reviews/<reviewId>/* — enumerate the user's reviews,
    // paginated (a single PostgREST select caps at ~1000 rows).
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data: reviews } = await supabase
        .from("reviews").select("id").eq("user_id", uid).range(from, from + PAGE - 1);
      const rows = (reviews ?? []) as { id: string }[];
      for (const r of rows) await this.removeStoragePrefix("review-photos", `reviews/${r.id}`);
      if (rows.length < PAGE) break;
    }
    // Storefront photos the user contributed (source='user'/'owner') live under
    // listing-photos/listings/<listingId>/* keyed by uploaded_by, NOT a uid path
    // prefix — so enumerate their rows, remove each blob, AND delete the rows, so no
    // active listing photo is left pointing at an erased object (broken hero image).
    // Page by 100 so remove()/in() payloads stay small; rows are deleted as we go, so
    // always read from 0. Non-Supabase (future R2) URLs skip the blob, still delete the row.
    const LP_PAGE = 100;
    for (;;) {
      const { data: photos } = await supabase
        .from("listing_photos").select("id, url").eq("uploaded_by", uid).range(0, LP_PAGE - 1);
      const rows = (photos ?? []) as { id: string; url: string }[];
      if (rows.length === 0) break;
      const paths = rows
        .map((p) => DatabaseService.storagePathFromPublicUrl(p.url, "listing-photos"))
        .filter((p): p is string => !!p);
      if (paths.length) await supabase.storage.from("listing-photos").remove(paths);
      await supabase.from("listing_photos").delete().in("id", rows.map((r) => r.id));
      if (rows.length < LP_PAGE) break;
    }
  }

  // Recursively remove everything under a bucket prefix. Supabase list() is one level and
  // caps at the page size, so page through with offset (collect fully BEFORE removing —
  // removing shifts offsets). Folder entries have a null id, files an id.
  private static async removeStoragePrefix(bucket: string, prefix: string): Promise<void> {
    const supabase = getClient();
    const PAGE = 100;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const entries: any[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: PAGE, offset });
      if (error || !data || data.length === 0) break;
      entries.push(...data);
      if (data.length < PAGE) break;
    }
    const files = entries.filter((e) => e.id !== null).map((e) => `${prefix}/${e.name}`);
    if (files.length) await supabase.storage.from(bucket).remove(files);
    for (const folder of entries.filter((e) => e.id === null)) {
      await this.removeStoragePrefix(bucket, `${prefix}/${folder.name}`);
    }
  }

  // === Admin Methods ===

  static async getAdminStats(): Promise<AdminStats | null> {
    const supabase = getClient();
    const { data, error } = await supabase.rpc("get_admin_stats");
    if (error) throw error;
    return data?.[0] || null;
  }

  static async getAllUsers(limit = 50, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("users")
      .select("*").order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  static async updateUserStatus(userId: string, isActive: boolean) {
    const supabase = getClient();
    const { error } = await supabase.from("users").update({ is_active: isActive }).eq("id", userId);
    if (error) throw error;
  }

  static async updateUserType(userId: string, userType: string) {
    const supabase = getClient();
    const { error } = await supabase.from("users").update({ user_type: userType }).eq("id", userId);
    if (error) throw error;
  }

  static async getFlaggedReviews(limit = 50, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("reviews")
      .select("*, user:users!reviews_user_id_fkey(username), listing:listings!reviews_listing_id_fkey(name)")
      .eq("is_flagged", true).order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  static async getFlaggedFacts(limit = 50, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("facts")
      .select("*, user:users!facts_user_id_fkey(username), listing:listings!facts_listing_id_fkey(name)")
      .eq("is_flagged", true).order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  static async updateReviewStatus(reviewId: string, status: string) {
    const supabase = getClient();
    const { error } = await supabase.from("reviews").update({ status, is_flagged: false }).eq("id", reviewId);
    if (error) throw error;
  }

  static async updateFactStatus(factId: string, verificationStatus: string) {
    const supabase = getClient();
    const { error } = await supabase.from("facts")
      .update({ verification_status: verificationStatus, is_flagged: false }).eq("id", factId);
    if (error) throw error;
  }

  // Inbound user reports (content_reports). Admin-only via RLS. Embeds the
  // reporter username and an inline preview of the reported review/fact so the
  // triage queue shows *what* was flagged, not just an opaque content_id.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  static async getContentReports(limit = 50, offset = 0, status?: string): Promise<any[]> {
    const supabase = getClient();
    let query = supabase.from("content_reports")
      .select("*, reporter:users!content_reports_reporter_id_fkey(username)");
    if (status) query = query.eq("status", status);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const reports: any[] = data || [];
    if (reports.length === 0) return reports;

    const reviewIds = reports.filter((r) => r.content_type === "review").map((r) => r.content_id);
    const factIds = reports.filter((r) => r.content_type === "fact").map((r) => r.content_id);
    const [rv, ft] = await Promise.all([
      reviewIds.length
        ? supabase.from("reviews").select("id, content").in("id", reviewIds)
        : Promise.resolve({ data: [] }),
      factIds.length
        ? supabase.from("facts").select("id, statement").in("id", factIds)
        : Promise.resolve({ data: [] }),
    ]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const reviewMap = new Map((rv.data || []).map((r: any) => [r.id, r.content]));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const factMap = new Map((ft.data || []).map((f: any) => [f.id, f.statement]));
    return reports.map((r) => ({
      ...r,
      preview: (r.content_type === "review" ? reviewMap.get(r.content_id) : factMap.get(r.content_id)) ?? null,
    }));
  }

  static async updateReportStatus(reportId: string, status: string) {
    const supabase = getClient();
    const { error } = await supabase.from("content_reports").update({ status }).eq("id", reportId);
    if (error) throw error;
  }

  // Atomic admin decision (decide_report RPC): hides the content AND resolves
  // the report in one transaction. 'hide' → review removed / fact retracted +
  // report 'actioned'; 'dismiss' → report 'dismissed'. is_admin-guarded server-side.
  static async decideReport(reportId: string, action: "hide" | "dismiss") {
    const supabase = getClient();
    const { error } = await supabase.rpc("decide_report", { p_report: reportId, p_action: action });
    if (error) throw error;
  }

  // Admin: list listing suggestions (newest first), optionally by status.
  // Joins the submitter username + resolved city name for the triage table.
  static async getListingSuggestions(limit = 50, offset = 0, status?: string): Promise<Record<string, unknown>[]> {
    const supabase = getClient();
    let query = supabase.from("listing_suggestions")
      .select("*, suggester:users!listing_suggestions_suggested_by_fkey(username), city:cities!listing_suggestions_city_code_fkey(name)");
    if (status) query = query.eq("status", status);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  // Atomic admin decision (decide_suggestion RPC): 'approve' creates the real
  // listings row + links it back; 'reject' just marks the suggestion. is_admin-guarded.
  static async decideSuggestion(suggestionId: string, action: "approve" | "reject", reason?: string) {
    const supabase = getClient();
    const { error } = await supabase.rpc("decide_suggestion", {
      p_suggestion: suggestionId,
      p_action: action,
      p_reason: reason?.trim() || null,
    });
    if (error) throw error;
  }

  // Count of open (pending) suggestions — drives the admin sidebar badge.
  static async getOpenSuggestionCount(): Promise<number> {
    const supabase = getClient();
    const { count, error } = await supabase.from("listing_suggestions")
      .select("id", { count: "exact", head: true }).eq("status", "pending");
    if (error) return 0;
    return count ?? 0;
  }

  // Admin: list active ownership override edges (newest first).
  static async getOwnershipOverrides(limit = 50, offset = 0): Promise<AdminOwnershipOverride[]> {
    const supabase = getClient();
    const { data, error } = await supabase
      .from("ownership_overrides")
      .select("id, child_cid, parent_cid, edge_kind, proportion, valid_from, valid_to, rank, active, note, created_at, created_by, updated_by")
      .eq("active", true)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return (data ?? []) as AdminOwnershipOverride[];
  }

  // Batch-fetch user id → username mappings for the admin UI (ownership audit trail,
  // created_by/updated_by columns). Returns only found rows; missing ids are absent.
  static async getUsersByIds(ids: string[]): Promise<Array<{ id: string; username: string }>> {
    if (ids.length === 0) return [];
    // Cap at 100 ids — admin pages are bounded by PAGE_SIZE=50, two uid cols each.
    const capped = ids.slice(0, 100);
    const supabase = getClient();
    const { data, error } = await supabase
      .from("users")
      .select("id, username")
      .in("id", capped);
    if (error) throw error;
    return (data ?? []) as Array<{ id: string; username: string }>;
  }

  // Admin: upsert (add or correct) one ownership edge. Returns the row id.
  static async upsertOwnershipOverride(input: {
    childCid: string; parentCid: string; edgeKind?: string;
    proportion?: number | null; validFrom?: string | null; validTo?: string | null;
    rank?: string; note?: string | null;
  }): Promise<string> {
    const supabase = getClient();
    const { data, error } = await supabase.rpc("upsert_ownership_override", {
      p_child: input.childCid,
      p_parent: input.parentCid,
      p_edge_kind: input.edgeKind ?? "parent_org",
      p_proportion: input.proportion ?? null,
      p_valid_from: input.validFrom ?? null,
      p_valid_to: input.validTo ?? null,
      p_rank: input.rank ?? "normal",
      p_note: input.note?.trim() || null,
    });
    if (error) throw error;
    return data as string;
  }

  // Admin: soft-delete (active=false) one override edge so it is auditable and
  // the next catalog rebuild skips it.
  static async deactivateOwnershipOverride(id: string): Promise<void> {
    const supabase = getClient();
    const { error } = await supabase.rpc("deactivate_ownership_override", { p_id: id });
    if (error) throw error;
  }

  // Count of open (pending) reports — drives the admin sidebar badge.
  static async getOpenReportCount(): Promise<number> {
    const supabase = getClient();
    const { count, error } = await supabase.from("content_reports")
      .select("id", { count: "exact", head: true }).eq("status", "pending");
    if (error) return 0;
    return count ?? 0;
  }

  // Count of pending storefront photos awaiting moderation — sidebar badge.
  static async getPendingListingPhotoCount(): Promise<number> {
    const supabase = getClient();
    const { count, error } = await supabase.from("listing_photos")
      .select("id", { count: "exact", head: true }).eq("status", "pending");
    if (error) return 0;
    return count ?? 0;
  }

  static async getPendingClaims(limit = 50, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("listing_claims")
      .select("*, user:users!listing_claims_user_id_fkey(username, user_type), listing:listings!listing_claims_listing_id_fkey(name, slug, address_line, city_code)")
      .eq("status", "pending").order("requested_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  static async getVerifiedClaims(limit = 50, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("listing_claims")
      .select("*, user:users!listing_claims_user_id_fkey(username), listing:listings!listing_claims_listing_id_fkey(name, slug)")
      .eq("status", "verified").order("verified_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  // Approve/reject/revoke a claim. Delegates to the atomic SECURITY DEFINER RPC
  // private.decide_claim which runs fetch + audit insert + row update + storage delete
  // + user promotion in a single transaction, preventing partial-update races.
  static async updateClaimStatus(
    claimId: string,
    status: string,
    adminId: string,
    rejectionReason?: string,
  ) {
    const supabase = getClient();
    const { error } = await supabase.rpc("decide_claim",
      { p_claim: claimId, p_status: status, p_admin: adminId, p_reason: rejectionReason ?? null });
    if (error) throw error;
  }

  static async revokeClaim(claimId: string, adminId: string, reason?: string) {
    return DatabaseService.updateClaimStatus(claimId, "revoked", adminId, reason);
  }

  static async getPendingEdits(limit = 50, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("listing_edits")
      .select("*, user:users!listing_edits_user_id_fkey(username), listing:listings!listing_edits_listing_id_fkey(name)")
      .eq("status", "pending").order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  static async updateEditStatus(editId: string, status: string, rejectionReason?: string) {
    const supabase = getClient();
    const updates: Record<string, unknown> = { status, reviewed_at: new Date().toISOString() };
    if (rejectionReason) updates.rejection_reason = rejectionReason;
    const { error } = await supabase.from("listing_edits").update(updates).eq("id", editId);
    if (error) throw error;
  }

  static async getAllListingsAdmin(limit = 50, offset = 0, status?: string) {
    const supabase = getClient();
    let query = supabase.from("listings")
      .select("*, created_by_user:users!listings_created_by_fkey(username)")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (status) query = query.eq("status", status);
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  static async updateListingStatus(listingId: string, status: string) {
    const supabase = getClient();
    const { error } = await supabase.from("listings").update({ status }).eq("id", listingId);
    if (error) throw error;
  }

  static async getAllReviewsAdmin(limit = 50, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("reviews")
      .select("*, user:users!reviews_user_id_fkey(username), listing:listings!reviews_listing_id_fkey(name)")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  static async getAllFactsAdmin(limit = 50, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("facts")
      .select("*, user:users!facts_user_id_fkey(username), listing:listings!facts_listing_id_fkey(name)")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  static async getModerationLog(limit = 50, offset = 0) {
    const supabase = getClient();
    const { data, error } = await supabase.from("moderation_log")
      .select("*, actor:users!moderation_log_actor_id_fkey(username)")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return data || [];
  }

  static generateSlug(text: string): string {
    return text.toLowerCase().trim()
      .replace(/ı/g, "i").replace(/İ/g, "i").replace(/ğ/g, "g").replace(/Ğ/g, "g")
      .replace(/ü/g, "u").replace(/Ü/g, "u").replace(/ş/g, "s").replace(/Ş/g, "s")
      .replace(/ö/g, "o").replace(/Ö/g, "o").replace(/ç/g, "c").replace(/Ç/g, "c")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/-+/g, "-");
  }
}
