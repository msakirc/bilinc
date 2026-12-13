import { supabase } from './supabase';
import { UserProfile, ListingStats, City, District, Category, EntityType, ListingPhoto, PUBLIC_FACT_STATUSES } from '../types';
import type { Ancestor } from './ancestors';
import {
  getListing as getCatalogListing,
  browseByCategory,
  browseByCityCategory,
  getRecentByType,
  getBrandProducts as dynamoBrandProducts,
  batchGetCards,
  CatalogListingCard,
} from './dynamodb';
import {
  searchListings as tursoSearch,
  searchSuggestions as tursoSuggestions,
  searchNearby as geoNearby,
} from './search';
import { processStorefrontImage } from './imageProcessing';

// ─── Helpers ───────────────────────────────────────────────────────

// Client-facing notification preferences (camelCase). Persisted server-side as
// snake_case columns on public.user_notification_prefs; the push-notify Edge
// Function reads them to decide what to deliver. Keys mirror the settings UI.
export interface NotificationPrefs {
  newReviews: boolean;
  factVerifications: boolean;
  voteNotifications: boolean;
  systemUpdates: boolean;
}

/**
 * Transform a DynamoDB CatalogListingCard to the snake_case format
 * that existing screens expect.
 */
function toEntityType(value: string): EntityType {
  return value === 'product' || value === 'brand' ? value : 'business';
}

// PostgREST embeds `fact_sources` as an array; flatten to a single `source`
// object (or null) so fact UIs read provenance uniformly. Rows with no embedded
// `fact_sources` key pass through untouched (keeps existing tests green).
const FACT_SOURCE_EMBED = 'fact_sources(source, source_url)';
function flattenFactSource(row: any) {
  if (!row || !('fact_sources' in row)) return row;
  const { fact_sources, ...rest } = row;
  const first = Array.isArray(fact_sources) ? fact_sources[0] : fact_sources;
  return { ...rest, source: first ?? null };
}

// Embedded business-owner response (one-per-item). PostgREST may return it as a
// to-one object or a one-element array; normalize to flat `ownerResponse` (text)
// + `ownerResponseId` (for edit). Rows without the embed key pass through.
const REVIEW_RESPONSE_EMBED = 'owner_response:review_responses(id, content, user_id)';
const FACT_RESPONSE_EMBED = 'owner_response:fact_responses(id, content, user_id)';
function flattenOwnerResponse(row: any) {
  if (!row || !('owner_response' in row)) return row;
  const { owner_response, ...rest } = row;
  const first = Array.isArray(owner_response) ? owner_response[0] : owner_response;
  return { ...rest, ownerResponse: first?.content ?? null, ownerResponseId: first?.id ?? null };
}

function cardToLegacy(card: CatalogListingCard) {
  const primaryPhoto =
    card.photos?.find((p) => p.primary)?.url || card.photos?.[0]?.url;
  return {
    id: card.id,
    name: card.name,
    slug: card.slug,
    entity_type: toEntityType(card.entityType),
    city_code: card.cityCode,
    average_rating: card.rating,
    total_reviews: card.totalReviews,
    photo_url: primaryPhoto,
  };
}

export class DatabaseService {
  // ─── Cities and Districts (Supabase) ──────────────────────────────

  static async getCities(): Promise<City[]> {
    const { data, error } = await supabase
      .from('cities')
      .select('*')
      .order('name');

    if (error) throw error;
    return data || [];
  }

  static async getDistricts(cityCode?: string): Promise<District[]> {
    let query = supabase
      .from('districts')
      .select('*')
      .order('name');

    if (cityCode) {
      query = query.eq('city_code', cityCode);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  // ─── Categories (Supabase) ────────────────────────────────────────

  static async getCategories(parentId?: string): Promise<Category[]> {
    let query = supabase
      .from('categories')
      .select('*')
      .order('sort_order');

    if (parentId === null) {
      // Get root categories
      query = query.is('parent_id', null);
    } else if (parentId) {
      query = query.eq('parent_id', parentId);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  // ─── User Profile (Supabase) ─────────────────────────────────────

  static async getUserProfile(userId: string): Promise<UserProfile | null> {
    const { data, error } = await supabase
      .rpc('get_user_profile', { p_user_id: userId });

    if (error) throw error;
    return data?.[0] || null;
  }

  // ─── Listing Detail (DynamoDB) ────────────────────────────────────

  static async getListing(listingId: string) {
    const catalog = await getCatalogListing(listingId);
    if (!catalog) return null;

    // Transform to match existing screen expectations (snake_case)
    return {
      id: catalog.id,
      name: catalog.name,
      slug: catalog.slug,
      entity_type: catalog.entityType,
      status: catalog.status,
      description: catalog.description,
      city_code: catalog.cityCode,
      district_id: catalog.districtId,
      address_line: catalog.addressLine,
      latitude: catalog.latitude,
      longitude: catalog.longitude,
      average_rating: catalog.rating,
      total_reviews: catalog.totalReviews,
      source: catalog.source,
      parent_id: catalog.parentId,
      created_at: catalog.createdAt,
      updated_at: catalog.updatedAt,
      // Flatten embedded data to match screen expectations
      contacts: catalog.contacts,
      hours: catalog.hours,
      photos: catalog.photos,
      categories: catalog.categories,
      // Product-specific
      product_data: catalog.productData,
    };
  }

  // ─── Search (Turso FTS5 + DynamoDB browse) ────────────────────────

  static async searchListings({
    query,
    entityType,
    classification,
    cityCode,
    categorySlug,
    parentId,
    minRating,
    hasReviews,
    limit = 20,
    offset = 0,
  }: {
    query?: string;
    entityType?: string;
    classification?: string;
    cityCode?: string;
    categorySlug?: string;
    parentId?: string;
    minRating?: number;
    hasReviews?: boolean;
    limit?: number;
    offset?: number;
  }) {
    if (query) {
      // Text search → Turso FTS5
      const results = await tursoSearch(query, {
        cityCode,
        entityType,
        categorySlug,
        limit,
        offset,
      });
      return results.map((r) => ({
        id: r.id,
        name: r.name,
        entity_type: r.entityType,
        city_code: r.cityCode,
        category_slug: r.categorySlug,
        average_rating: r.rating,
        total_reviews: r.totalReviews,
        photo_url: r.photoUrl,
      }));
    }

    // No text query → DynamoDB category/city browse
    if (cityCode && categorySlug) {
      const result = await browseByCityCategory(cityCode, categorySlug, limit);
      return result.items.map(cardToLegacy);
    }

    if (categorySlug) {
      const result = await browseByCategory(categorySlug, limit);
      return result.items.map(cardToLegacy);
    }

    // Fallback: return empty for filter-only queries without category
    return [];
  }

  // Nearby search — Turso geo via the search proxy (catalog left Supabase).
  static async searchNearby({
    latitude,
    longitude,
    radiusKm = 5,
    categorySlug,
    entityType,
    minRating,
    limit = 20,
  }: {
    latitude: number;
    longitude: number;
    radiusKm?: number;
    categorySlug?: string;
    entityType?: string;
    classification?: string;
    parentId?: string;
    minRating?: number;
    limit?: number;
    offset?: number;
  }) {
    const results = await geoNearby(latitude, longitude, {
      radiusKm,
      categorySlug,
      entityType,
      limit,
    });
    return results
      .filter((r) => minRating == null || r.rating >= minRating)
      .map((r) => ({
        id: r.id,
        name: r.name,
        entity_type: r.entityType,
        city_code: r.cityCode,
        category_slug: r.categorySlug,
        average_rating: r.rating,
        total_reviews: r.totalReviews,
        latitude: r.latitude,
        longitude: r.longitude,
        photo_url: r.photoUrl,
        distance_km: r.distanceKm,
      }));
  }

  // Search suggestions (Turso FTS5 prefix match)
  static async getSearchSuggestions(query: string, limit = 10) {
    const results = await tursoSuggestions(query, limit);
    return results.map((r) => ({
      id: r.id,
      name: r.name,
      entity_type: r.entityType,
      category_slug: r.categorySlug,
    }));
  }

  // Browse by category (DynamoDB)
  static async browseCategory({
    categorySlug,
    entityType,
    classification,
    cityCode,
    minRating,
    sortBy = 'rating',
    limit = 20,
    offset = 0,
  }: {
    categorySlug: string;
    entityType?: string;
    classification?: string;
    cityCode?: string;
    minRating?: number;
    sortBy?: string;
    limit?: number;
    offset?: number;
  }) {
    if (cityCode) {
      const result = await browseByCityCategory(cityCode, categorySlug, limit);
      return result.items.map(cardToLegacy);
    }

    const result = await browseByCategory(categorySlug, limit);
    return result.items.map(cardToLegacy);
  }

  // Get categories for entity type (Supabase)
  static async getCategoriesForType(entityType: string, parentOnly = false) {
    const { data, error } = await supabase.rpc('get_categories_for_type', {
      p_entity_type: entityType,
      p_parent_only: parentOnly,
    });

    if (error) throw error;
    return data || [];
  }

  // Brand products (DynamoDB GSI4)
  static async getBrandProducts(brandId: string) {
    const items = await dynamoBrandProducts(brandId);
    return items.map(cardToLegacy);
  }

  // Company branches (DynamoDB GSI4 — children filtered to businesses)
  static async getCompanyBranches(companyId: string, cityCode?: string) {
    const children = await dynamoBrandProducts(companyId);
    return children
      .filter((c) => c.entityType === 'business')
      .filter((c) => !cityCode || c.cityCode === cityCode)
      .map(cardToLegacy);
  }

  // Get listing breadcrumb (DynamoDB — walk the parentId chain root→current)
  static async getListingBreadcrumb(listingId: string) {
    const chain: Array<{ id: string; name: string; slug: string; entity_type: string }> = [];
    let currentId: string | undefined = listingId;
    let guard = 0;
    while (currentId && guard < 5) {
      const node = await getCatalogListing(currentId);
      if (!node) break;
      chain.unshift({
        id: node.id,
        name: node.name,
        slug: node.slug,
        entity_type: node.entityType,
      });
      currentId = node.parentId;
      guard += 1;
    }
    return chain;
  }

  static async getListingStats(listingId: string): Promise<ListingStats | null> {
    const { data, error } = await supabase
      .rpc('get_listing_stats', { p_listing_id: listingId });

    if (error) throw error;
    return data?.[0] || null;
  }

  // ─── Security Questions (Supabase) ───────────────────────────────

  static async setSecurityQuestions(
    question1: string,
    answer1: string,
    question2: string,
    answer2: string
  ): Promise<boolean> {
    const { data, error } = await supabase.rpc('set_security_questions', {
      p_question_1: question1,
      p_answer_1: answer1,
      p_question_2: question2,
      p_answer_2: answer2,
    });

    if (error) throw error;
    return data;
  }

  static async getSecurityQuestions(username: string): Promise<{question_1: string, question_2: string} | null> {
    const { data, error } = await supabase.rpc('get_security_questions', {
      p_username: username,
    });

    if (error) throw error;
    return data?.[0] || null;
  }

  static async verifySecurityAnswers(
    username: string,
    answer1: string,
    answer2: string
  ): Promise<{success: boolean, message: string, reset_token?: string}> {
    const { data, error } = await supabase.rpc('verify_security_answers', {
      p_username: username,
      p_answer_1: answer1,
      p_answer_2: answer2,
    });

    if (error) throw error;
    return data?.[0] || { success: false, message: 'Verification failed' };
  }

  // ─── Utility (Supabase) ──────────────────────────────────────────

  static async refreshMaterializedViews(): Promise<void> {
    const { error } = await supabase.rpc('refresh_materialized_views');
    if (error) throw error;
  }

  // ─── Facts & Reviews (Supabase — unchanged) ──────────────────────

  static async getListingFacts(listingId: string, limit = 10) {
    const { data, error } = await supabase
      .from('facts')
      .select(`
        *,
        user:users!facts_user_id_fkey(username, reputation_score, credibility_level),
        ${FACT_SOURCE_EMBED},
        ${FACT_RESPONSE_EMBED}
      `)
      .eq('listing_id', listingId)
      .eq('is_flagged', false)
      .in('verification_status', PUBLIC_FACT_STATUSES)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return (data || []).map(flattenFactSource).map(flattenOwnerResponse);
  }

  // Ancestor (company/holding) facts cascaded DOWN onto a child page via the
  // ownership graph. Same visibility gate as getListingFacts, but keyed on the
  // ancestor ids and tier-annotated so the UI can render "about {tier} {name}".
  // Reviews are NEVER cascaded — this path is facts-only by construction.
  static async getAncestorFacts(ancestors: Ancestor[], limit = 10) {
    if (ancestors.length === 0) return [];
    const ids = ancestors.map((a) => a.listingId);
    const byId = new Map(ancestors.map((a) => [a.listingId, a]));
    const { data, error } = await supabase
      .from('facts')
      .select(`
        *,
        user:users!facts_user_id_fkey(username, reputation_score, credibility_level),
        ${FACT_SOURCE_EMBED},
        ${FACT_RESPONSE_EMBED}
      `)
      .in('listing_id', ids)
      .eq('is_flagged', false)
      .in('verification_status', PUBLIC_FACT_STATUSES)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return (data || [])
      .map(flattenFactSource)
      .map(flattenOwnerResponse)
      .map((f: any) => {
        const a = byId.get(f.listing_id);
        return { ...f, sourceTier: a?.orgKind, sourceName: a?.name };
      });
  }

  static async getListingReviews(listingId: string, limit = 10) {
    const { data, error } = await supabase
      .from('reviews')
      // review_photos embed is RLS-gated to status='active' (review_photos_select_active),
      // so only approved photos ever reach the app.
      .select(`
        *,
        user:users!reviews_user_id_fkey(username, reputation_score, credibility_level),
        review_photos(id, url),
        ${REVIEW_RESPONSE_EMBED}
      `)
      .eq('listing_id', listingId)
      .eq('is_flagged', false)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return (data || []).map(flattenOwnerResponse);
  }

  // Active storefront photos for the business hero (Panoramax hotlinks + user/
  // owner R2 uploads). NEW read: the app previously rendered only the DynamoDB
  // serving `photos[]` (OFF/Commons). RLS gates status='active'; the explicit
  // filter mirrors the web SSR read. is_primary first, then newest.
  static async getListingPhotos(listingId: string): Promise<ListingPhoto[]> {
    const { data, error } = await supabase
      .from('listing_photos')
      .select('id, listing_id, uploaded_by, url, caption, source, attribution, is_primary, status, sort_order, created_at')
      .eq('listing_id', listingId)
      .eq('status', 'active')
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw error;
    return (data as ListingPhoto[]) || [];
  }

  static async submitReview({
    listingId,
    rating,
    title,
    content,
  }: {
    listingId: string;
    rating: number;
    title?: string;
    content: string;
  }) {
    // reviews RLS requires auth.uid() = user_id, and the column has no default,
    // so set it explicitly. Use the local session (getSession is offline and
    // reliable; getUser does a network round-trip that can fail on RN).
    const { data: sessionData } = await supabase.auth.getSession();
    const session = sessionData?.session;
    const { data, error } = await supabase
      .from('reviews')
      .insert({
        listing_id: listingId,
        rating,
        title,
        content,
        user_id: session?.user?.id,
      })
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  static async updateReview(
    id: string,
    { rating, content, title }: { rating: number; content: string; title?: string }
  ) {
    // RLS reviews_update_own pins to the owner; the edit-lock trigger rejects edits
    // after the first vote (surfaced as a 'review_locked: …' error message).
    const { data, error } = await supabase
      .from('reviews')
      .update({ rating, content, title })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  // ─── Owner Responses (business-owner replies to reviews/facts) ────
  //
  // RLS (review_responses_insert_owner / fact_responses_insert_owner in
  // policies.sql) only lets a VERIFIED listing owner write these — the client
  // gate below is UX, not security. One response per item (UNIQUE review_id /
  // fact_id), so we upsert to support editing an existing reply.

  /**
   * True when the current session user is a verified owner of the listing.
   * Reuses the canonical public.user_owns_listing() — the exact gate the
   * response INSERT policies enforce (verified, non-expired claim, hierarchy-aware).
   */
  static async isListingOwner(listingId: string): Promise<boolean> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return false;
    const { data, error } = await supabase.rpc('user_owns_listing', {
      p_user_id: session.user.id,
      p_listing_id: listingId,
    });
    if (error) throw error;
    return data === true;
  }

  static async submitReviewResponse({
    reviewId,
    listingId,
    content,
  }: {
    reviewId: string;
    listingId: string;
    content: string;
  }) {
    const { data: { session } } = await supabase.auth.getSession();
    const { data, error } = await supabase
      .from('review_responses')
      .upsert(
        {
          review_id: reviewId,
          listing_id: listingId,
          content: content.trim(),
          user_id: session?.user?.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'review_id' }
      )
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  static async submitFactResponse({
    factId,
    listingId,
    content,
  }: {
    factId: string;
    listingId: string;
    content: string;
  }) {
    const { data: { session } } = await supabase.auth.getSession();
    const { data, error } = await supabase
      .from('fact_responses')
      .upsert(
        {
          fact_id: factId,
          listing_id: listingId,
          content: content.trim(),
          user_id: session?.user?.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'fact_id' }
      )
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  // ─── Fact Checks (community verify/dispute/needs_evidence, Supabase) ─

  /**
   * Submit or update a community fact check vote for the current user.
   * One vote per user per fact (upserts on conflict fact_id,user_id).
   * RLS ensures only authenticated users can insert, one row per fact per user.
   * UI wiring (verify/dispute buttons) is separate from this service method.
   */
  static async submitFactCheck({
    factId,
    vote,
    comment,
    evidenceUrl,
  }: {
    factId: string;
    vote: 'verify' | 'dispute' | 'needs_evidence';
    comment?: string;
    evidenceUrl?: string;
  }) {
    // fact_checks RLS requires auth.uid() = user_id, no column default -> set it.
    const { data: sessionData } = await supabase.auth.getSession();
    const session = sessionData?.session;
    const payload: Record<string, any> = {
      fact_id: factId,
      vote,
      user_id: session?.user?.id,
    };
    if (comment !== undefined) payload.comment = comment;
    if (evidenceUrl !== undefined) payload.evidence_url = evidenceUrl;

    const { data, error } = await supabase
      .from('fact_checks')
      .upsert(payload, { onConflict: 'fact_id,user_id' })
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  static async submitFact({
    listingId,
    statement,
    category,
    truthGuarantee = true,
    evidenceUrl,
  }: {
    listingId: string;
    statement: string;
    category: string;
    truthGuarantee?: boolean;
    evidenceUrl?: string;
  }) {
    // facts RLS requires auth.uid() = user_id, and the column has no default,
    // so set it explicitly (same fix as submitReview). getSession is offline
    // and reliable; getUser does a network round-trip that can fail on RN.
    const { data: sessionData } = await supabase.auth.getSession();
    const session = sessionData?.session;
    const payload: Record<string, any> = {
      listing_id: listingId,
      statement,
      category,
      truth_guarantee: truthGuarantee,
      verification_status: 'pending',
      user_id: session?.user?.id,
    };
    const trimmedEvidence = evidenceUrl?.trim();
    if (trimmedEvidence) payload.evidence_url = trimmedEvidence;
    const { data, error } = await supabase
      .from('facts')
      .insert(payload)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  static async updateFact(
    id: string,
    { statement, category, evidenceUrl }: { statement: string; category: string; evidenceUrl?: string }
  ) {
    // RLS facts_update_own pins to the owner; the edit-lock trigger rejects edits
    // after votes/verification (surfaced as a 'fact_locked: …' error message).
    // edited_at is stamped server-side (facts_set_edited_at trigger), not here.
    const patch: Record<string, any> = { statement, category };
    // undefined = caller doesn't manage evidence; empty string = user cleared it.
    if (evidenceUrl !== undefined) patch.evidence_url = evidenceUrl.trim() || null;
    const { data, error } = await supabase
      .from('facts')
      .update(patch)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  // ─── Home Page Listings (DynamoDB) ────────────────────────────────

  // Trending = Supabase-aggregated top-N (get_trending_listings, db/trending.sql):
  // recent review/verified-fact engagement ranks the listing ids, then the card
  // data is hydrated from the DynamoDB serving projection. Until real engagement
  // accrues the RPC returns nothing, so we fall back to the recently-added-with-
  // reviews cold-start heuristic (a fresh serving catalog has rating/reviews=0,
  // user content lives in Supabase — see db/trending.sql header).
  static readonly TRENDING_WINDOW_DAYS = 30;

  static async getTrendingListings(limit = 5) {
    try {
      const { data, error } = await supabase.rpc('get_trending_listings', {
        p_limit: limit,
        p_days: DatabaseService.TRENDING_WINDOW_DAYS,
      });
      if (error) throw error;

      const ids: string[] = (data || [])
        .map((r: any) => r.listing_id)
        .filter(Boolean);

      if (ids.length > 0) {
        const cards = await batchGetCards(ids);
        // BatchGetItem drops the score order (and any un-hydratable id) — restore
        // the RPC ranking and skip ids the serving catalog can't resolve.
        const byId = new Map(cards.map((c) => [c.id, c]));
        const ordered = ids
          .map((id) => byId.get(id))
          .filter((c): c is CatalogListingCard => c != null);
        if (ordered.length > 0) return ordered.map(cardToLegacy);
      }
    } catch {
      // fall through to the cold-start heuristic below
    }

    // Cold-start fallback: recently added businesses that have any reviews.
    // Self-guaranteeing — if the fallback itself fails (DynamoDB down) return []
    // rather than throw, so every caller of the home rail is safe without its
    // own .catch() (mirrors the web /api/catalog/trending route).
    try {
      const items = await getRecentByType('business', limit * 3);
      return items
        .filter((i) => i.totalReviews > 0)
        .sort((a, b) => b.totalReviews - a.totalReviews)
        .slice(0, limit)
        .map(cardToLegacy);
    } catch {
      return [];
    }
  }

  static async getRecentlyAddedListings(limit = 5) {
    const items = await getRecentByType('business', limit);
    return items.map(cardToLegacy);
  }

  // ─── Verified Facts & Tağşiş (Supabase — unchanged) ──────────────

  static async getRecentVerifiedFacts(limit = 5) {
    const { data, error } = await supabase
      .from('facts')
      .select(`
        *,
        user:users!facts_user_id_fkey(username, reputation_score, credibility_level),
        listing:listings!facts_listing_id_fkey(name, slug),
        ${FACT_SOURCE_EMBED}
      `)
      .eq('verification_status', 'verified')
      .eq('is_flagged', false)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return (data || []).map(flattenFactSource);
  }

  // ─── User Activity (Supabase — FK join, matches web) ─────────────
  // Use the listings FK join (same as web) rather than denormalized
  // listing_name/listing_slug columns, which may not exist in the schema.
  // The join already returns `listing: { name, slug }` in the shape screens expect.

  static async getUserReviews(userId: string, limit = 20) {
    const { data, error } = await supabase
      .from('reviews')
      .select('*, listing:listings!reviews_listing_id_fkey(name, slug), review_votes(count)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return data || [];
  }

  static async getUserFacts(userId: string, limit = 20) {
    const { data, error } = await supabase
      .from('facts')
      .select('*, listing:listings!facts_listing_id_fkey(name, slug), fact_checks(count), fact_votes(count)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return data || [];
  }

  // ─── Account (Supabase) ──────────────────────────────────────────

  // Permanently delete the calling user's account + all their data.
  // Backed by the SECURITY DEFINER delete_account() RPC, which derives the
  // target from auth.uid() (no spoofable parameter). The caller must sign out
  // afterwards — the auth identity no longer exists.
  static async deleteAccount(): Promise<void> {
    const { error } = await supabase.rpc('delete_account');
    if (error) throw error;
  }

  // ─── Moderation: report content + block users (Supabase) ─────────
  // App Store guideline 1.2 requires both a report mechanism and user blocking
  // for user-generated content. RLS pins reporter_id/blocker_id to auth.uid().

  static async reportContent({
    contentType,
    contentId,
    reason,
    note,
  }: {
    contentType: 'review' | 'fact' | 'listing_photo';
    contentId: string;
    reason: 'spam' | 'offensive' | 'false_info' | 'harassment' | 'other';
    note?: string;
  }): Promise<void> {
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase.from('content_reports').insert({
      reporter_id: session?.user?.id,
      content_type: contentType,
      content_id: contentId,
      reason,
      note: note?.trim() || null,
    });
    if (error) throw error;
  }

  // ─── Listing suggestions (report a missing business/product/brand) ─
  // The catalog is scraper-fed; this is the user-facing "you're missing X"
  // door. RLS pins suggested_by to auth.uid(); admins triage + approve via the
  // decide_suggestion() RPC, which then creates the real listings row.
  static async submitListingSuggestion({
    name,
    entityType,
    cityCode,
    categoryHint,
    note,
  }: {
    name: string;
    entityType: 'business' | 'product' | 'brand';
    cityCode?: string | null;
    categoryHint?: string | null;
    note?: string | null;
  }): Promise<void> {
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase.from('listing_suggestions').insert({
      suggested_by: session?.user?.id,
      name: name.trim(),
      entity_type: entityType,
      city_code: cityCode || null,
      category_hint: categoryHint?.trim() || null,
      note: note?.trim() || null,
    });
    if (error) throw error;
  }

  static async blockUser(blockedId: string): Promise<void> {
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase.from('user_blocks').insert({
      blocker_id: session?.user?.id,
      blocked_id: blockedId,
    });
    if (error) throw error;
  }

  static async unblockUser(blockedId: string): Promise<void> {
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase
      .from('user_blocks')
      .delete()
      .eq('blocker_id', session?.user?.id)
      .eq('blocked_id', blockedId);
    if (error) throw error;
  }

  // Returns the ids the current user has blocked, for client-side UGC filtering.
  static async getBlockedUserIds(): Promise<string[]> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return [];
    const { data, error } = await supabase
      .from('user_blocks')
      .select('blocked_id')
      .eq('blocker_id', session.user.id);
    if (error) throw error;
    return (data || []).map((r: any) => r.blocked_id);
  }

  // The full block list with usernames, for the "manage blocked users" screen.
  static async getBlockedUsers(): Promise<
    { id: string; username: string; display_name: string | null }[]
  > {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return [];
    const { data, error } = await supabase
      .from('user_blocks')
      .select('blocked_id, blocked:users!user_blocks_blocked_id_fkey(username, display_name)')
      .eq('blocker_id', session.user.id)
      .order('created_at', { ascending: false });
    if (error) return [];
    return (data || []).map((r: any) => ({
      id: r.blocked_id,
      username: r.blocked?.username ?? '',
      display_name: r.blocked?.display_name ?? null,
    }));
  }

  // ─── Push notifications ──────────────────────────────────────────────
  // Persist this device's Expo push token so the push-notify Edge Function can
  // reach the user. Deduped on the token itself (a device has one token; on
  // re-login it may move to a new user_id — the upsert reassigns it). RLS pins
  // user_id to auth.uid(), so a client can only ever write its own row.
  static async registerPushToken(token: string, platform: string): Promise<void> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const { error } = await supabase.from('user_push_tokens').upsert(
      { user_id: session.user.id, token, platform },
      { onConflict: 'token' },
    );
    if (error) throw error;
  }

  // Drop this device's token on sign-out so a logged-out phone stops receiving
  // the previous user's notifications.
  static async removePushToken(token: string): Promise<void> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const { error } = await supabase
      .from('user_push_tokens')
      .delete()
      .eq('token', token)
      .eq('user_id', session.user.id);
    if (error) throw error;
  }

  // Server-side notification preferences. Absence of a row means "all on" (the
  // DB default), so any read failure / missing row falls back to all-enabled —
  // the send path must fail open, never silently drop delivery.
  static async getNotificationPrefs(): Promise<NotificationPrefs> {
    const defaults: NotificationPrefs = {
      newReviews: true,
      factVerifications: true,
      voteNotifications: true,
      systemUpdates: true,
    };
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return defaults;
    const { data, error } = await supabase
      .from('user_notification_prefs')
      .select('new_reviews, fact_verifications, vote_notifications, system_updates')
      .eq('user_id', session.user.id)
      .single();
    if (error || !data) return defaults;
    return {
      newReviews: data.new_reviews,
      factVerifications: data.fact_verifications,
      voteNotifications: data.vote_notifications,
      systemUpdates: data.system_updates,
    };
  }

  static async saveNotificationPrefs(prefs: NotificationPrefs): Promise<void> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const { error } = await supabase.from('user_notification_prefs').upsert(
      {
        user_id: session.user.id,
        new_reviews: prefs.newReviews,
        fact_verifications: prefs.factVerifications,
        vote_notifications: prefs.voteNotifications,
        system_updates: prefs.systemUpdates,
      },
      { onConflict: 'user_id' },
    );
    if (error) throw error;
  }

  // KVKK right-to-erasure: remove the user's uploaded media from Storage BEFORE
  // calling delete_account(). Direct DELETE on storage.objects is blocked by Supabase
  // (SQLSTATE 42501 — "use the Storage API"), and only the Storage API removes the
  // underlying S3 blob, so erasure must happen client-side here. Best-effort: attempt
  // every prefix, but never let a storage failure block account deletion.
  static async purgeMyStorage(): Promise<void> {
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) return;

    // 1. Verification media: bilinc-verification/<uid>/<claimId>/video.mp4
    await this.removeStoragePrefix('bilinc-verification', uid);

    // 2. Review photos: review-photos/reviews/<reviewId>/* — enumerate the user's
    //    own reviews (their rows cascade-delete with the account, but the Storage
    //    blobs, keyed by reviewId, would otherwise be orphaned). Paginate: a single
    //    PostgREST select caps at ~1000 rows, so page until a short page.
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data: reviews } = await supabase
        .from('reviews').select('id').eq('user_id', uid).range(from, from + PAGE - 1);
      const rows = (reviews ?? []) as { id: string }[];
      for (const r of rows) await this.removeStoragePrefix('review-photos', `reviews/${r.id}`);
      if (rows.length < PAGE) break;
    }

    // 3. Storefront photos the user contributed (source='user'/'owner'): the blobs
    //    live under listing-photos/listings/<listingId>/* keyed by uploaded_by (not a
    //    uid path prefix), so enumerate their rows, remove each blob, AND delete the
    //    rows so no active listing photo is left pointing at an erased object. Page by
    //    100 so remove()/in() payloads stay small (rows are deleted as we go, so each
    //    page reads from 0). Non-Supabase (future R2) URLs skip the blob but still
    //    delete the row.
    const LP_PAGE = 100;
    for (;;) {
      const { data: photos } = await supabase
        .from('listing_photos').select('id, url').eq('uploaded_by', uid).range(0, LP_PAGE - 1);
      const rows = (photos ?? []) as { id: string; url: string }[];
      if (rows.length === 0) break;
      const paths = rows
        .map((r) => this.storagePathFromPublicUrl(r.url, 'listing-photos'))
        .filter((p): p is string => !!p);
      if (paths.length) await supabase.storage.from('listing-photos').remove(paths);
      await supabase.from('listing_photos').delete().in('id', rows.map((r) => r.id));
      if (rows.length < LP_PAGE) break;
    }
  }

  // Recursively remove everything under a bucket prefix. Supabase list() is one level
  // deep and caps at the page size, so page through with offset (collect fully BEFORE
  // removing — removing shifts offsets). Folder entries have a null id, files an id.
  private static async removeStoragePrefix(bucket: string, prefix: string): Promise<void> {
    const PAGE = 100;
    const entries: any[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: PAGE, offset });
      if (error || !data || data.length === 0) break;
      entries.push(...data);
      if (data.length < PAGE) break;
    }
    const files = entries.filter((e: any) => e.id !== null).map((e: any) => `${prefix}/${e.name}`);
    if (files.length) await supabase.storage.from(bucket).remove(files);
    for (const folder of entries.filter((e: any) => e.id === null)) {
      await this.removeStoragePrefix(bucket, `${prefix}/${folder.name}`);
    }
  }

  // ─── User Stats (Supabase — unchanged) ───────────────────────────

  static async getUserStats(userId: string) {
    // get_user_profile aggregates counts + helpful votes + verified facts in one RPC.
    const profile = (await this.getUserProfile(userId)) as any;
    if (!profile) {
      return { totalReviews: 0, totalFacts: 0, helpfulVotes: 0, factVerificationRate: 0 };
    }

    const totalFacts = Number(profile.total_facts) || 0;
    const verifiedFacts = Number(profile.verified_facts) || 0;

    return {
      totalReviews: Number(profile.total_reviews) || 0,
      totalFacts,
      helpfulVotes: Number(profile.helpful_votes_received) || 0,
      factVerificationRate: totalFacts ? Math.round((verifiedFacts / totalFacts) * 100) : 0,
    };
  }

  // ─── Voting (Supabase — unchanged) ───────────────────────────────

  static async voteOnReview(reviewId: string, voteType: 'helpful' | 'not_helpful') {
    // review_votes RLS requires auth.uid() = user_id, no column default -> set it.
    const { data: sessionData } = await supabase.auth.getSession();
    const session = sessionData?.session;
    const { data, error } = await supabase
      .from('review_votes')
      .upsert({
        review_id: reviewId,
        vote_type: voteType,
        user_id: session?.user?.id,
      }, { onConflict: 'review_id,user_id' })
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  static async voteOnFact(factId: string, voteType: 'helpful' | 'not_helpful') {
    // fact_votes RLS requires auth.uid() = user_id, no column default -> set it.
    const { data: sessionData } = await supabase.auth.getSession();
    const session = sessionData?.session;
    const { data, error } = await supabase
      .from('fact_votes')
      .upsert({
        fact_id: factId,
        vote_type: voteType,
        user_id: session?.user?.id,
      }, { onConflict: 'fact_id,user_id' })
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  static async deleteReviewVote(reviewId: string) {
    const { error } = await supabase
      .from('review_votes')
      .delete()
      .eq('review_id', reviewId);

    if (error) throw error;
  }

  static async deleteFactVote(factId: string) {
    const { error } = await supabase
      .from('fact_votes')
      .delete()
      .eq('fact_id', factId);

    if (error) throw error;
  }

  // ─── Delete (Supabase — unchanged) ───────────────────────────────

  static async deleteReview(reviewId: string) {
    // Delete the review's photos from Storage FIRST. Their review_photos rows
    // cascade when the review is deleted, but Supabase blocks DB-level deletes on
    // storage.objects ("Use the Storage API instead"), so a cascade alone orphans
    // the objects (recurring storage cost + a KVKK-erasure gap). Orchestrate the
    // removal here via the Storage API, mirroring deleteReviewPhoto / delete_account.
    // Best-effort: never block the review delete on a storage hiccup.
    try {
      const photos = await this.getReviewPhotos(reviewId);
      const paths = photos
        .map((p) => this.storagePathFromPublicUrl(p.url, 'review-photos'))
        .filter((p): p is string => !!p);
      if (paths.length > 0) {
        const { error: rmError } = await supabase.storage.from('review-photos').remove(paths);
        if (rmError) console.warn('review photo storage cleanup failed:', rmError.message);
      }
    } catch (e) {
      console.warn('review photo storage cleanup skipped:', e);
    }

    const { error } = await supabase
      .from('reviews')
      .delete()
      .eq('id', reviewId);

    if (error) throw error;
  }

  static async deleteFact(factId: string) {
    const { error } = await supabase
      .from('facts')
      .delete()
      .eq('id', factId);

    if (error) throw error;
  }

  // ─── Image Upload (Supabase Storage — unchanged) ─────────────────

  static async uploadImage(uri: string, bucket: string, path: string): Promise<string> {
    const response = await fetch(uri);
    const blob = await response.blob();

    const fileExt = uri.split('.').pop()?.toLowerCase() || 'jpg';
    const filePath = `${path}/${Date.now()}.${fileExt}`;

    const { error: uploadError } = await supabase.storage
      .from(bucket)
      .upload(filePath, blob, {
        contentType: `image/${fileExt === 'png' ? 'png' : 'jpeg'}`,
        upsert: false,
      });

    if (uploadError) throw uploadError;

    const { data } = supabase.storage.from(bucket).getPublicUrl(filePath);
    return data.publicUrl;
  }

  static async uploadReviewPhotos(reviewId: string, imageUris: string[], startOrder = 0): Promise<void> {
    for (let i = 0; i < imageUris.length; i++) {
      try {
        const url = await this.uploadImage(imageUris[i], 'review-photos', `reviews/${reviewId}`);
        await supabase.from('review_photos').insert({
          review_id: reviewId,
          url,
          sort_order: startOrder + i,
        });
      } catch (error) {
        console.error(`Failed to upload photo ${i + 1}:`, error);
        // Continue with remaining photos
      }
    }
  }

  // User-contributed storefront photos (Layer-B). Each picked image is resized +
  // re-encoded to WEBP client-side (processStorefrontImage drops EXIF/GPS — the
  // KVKK control) BEFORE it ever leaves the device, then uploaded to the
  // dedicated listing-photos bucket and indexed in listing_photos as source='user'.
  // The DB source-aware gate (listing_photo_moderation.sql) forces these to
  // status='pending' regardless of what the client sends, so they stay invisible
  // to the public until an admin approves them in /yonetim/fotolar. is_primary and
  // status are deliberately NOT set here (source gate owns status; is_primary would
  // collide on idx_listing_photos_primary). Best-effort per file (mirrors reviews).
  static async uploadListingPhoto(listingId: string, imageUris: string[], startOrder = 0): Promise<void> {
    const { data: sessionData } = await supabase.auth.getSession();
    const uid = sessionData?.session?.user?.id;
    // Fail loudly if the session expired: without a uid the insert sends
    // uploaded_by=NULL, RLS listing_photos_insert_auth rejects it, and the caller
    // would otherwise be told "submitted" while nothing was saved. Throw so the
    // screen surfaces the error instead of a false success.
    if (!uid) throw new Error('not authenticated');
    for (let i = 0; i < imageUris.length; i++) {
      let uploadedPath: string | null = null;
      try {
        const processed = await processStorefrontImage(imageUris[i]);
        const response = await fetch(processed);
        const blob = await response.blob();
        const filePath = `listings/${listingId}/${Date.now()}-${i}.webp`;
        const { error: upErr } = await supabase.storage
          .from('listing-photos')
          .upload(filePath, blob, { contentType: 'image/webp', upsert: false });
        if (upErr) throw upErr;
        uploadedPath = filePath;
        const { data } = supabase.storage.from('listing-photos').getPublicUrl(filePath);
        const { error } = await supabase.from('listing_photos').insert({
          listing_id: listingId,
          url: data.publicUrl,
          uploaded_by: uid,
          source: 'user',
          sort_order: startOrder + i,
        });
        if (error) throw error;
      } catch (error) {
        console.error(`Failed to upload storefront photo ${i + 1}:`, error);
        // Row insert failed after the object landed (RLS / cap trigger / CHECK) —
        // remove the now-orphaned public object so it can't leak or accrue cost.
        if (uploadedPath) {
          try {
            await supabase.storage.from('listing-photos').remove([uploadedPath]);
          } catch (cleanupErr) {
            console.warn('orphan storefront-photo cleanup failed:', cleanupErr);
          }
        }
        // Continue with remaining photos
      }
    }
  }

  // Existing photos for a review (edit flow). RLS review_photos_select_authed
  // (own-review branch) makes the author's own pending/active photos readable;
  // ordering matches how they were uploaded.
  static async getReviewPhotos(reviewId: string): Promise<{ id: string; url: string }[]> {
    const { data, error } = await supabase
      .from('review_photos')
      .select('id, url')
      .eq('review_id', reviewId)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  // Remove a review photo: delete the storage object (best-effort) then the row.
  // RLS review_photos_delete_author pins the delete to the review's author.
  static async deleteReviewPhoto(photo: { id: string; url: string }): Promise<void> {
    const path = this.storagePathFromPublicUrl(photo.url, 'review-photos');
    if (path) {
      const { error: rmError } = await supabase.storage.from('review-photos').remove([path]);
      // A missing/renamed object shouldn't block removing the DB row.
      if (rmError) console.warn('review photo storage remove failed:', rmError.message);
    }
    const { error } = await supabase.from('review_photos').delete().eq('id', photo.id);
    if (error) throw error;
  }

  // Public Storage URLs look like `.../object/public/<bucket>/<path>`. Recover the
  // in-bucket <path> for storage.remove(); returns null for a non-matching URL.
  private static storagePathFromPublicUrl(url: string, bucket: string): string | null {
    const marker = `/object/public/${bucket}/`;
    const i = url.indexOf(marker);
    return i >= 0 ? decodeURIComponent(url.slice(i + marker.length)) : null;
  }

  // ─── Listing Claims (Supabase) ────────────────────────────────────

  /**
   * Create a new listing ownership claim.
   * RLS policy (listing_claims_insert_self) requires status='pending'.
   * Returns the new claim id.
   */
  static async createClaim(params: {
    listingId: string;
    userId: string;
    role: 'owner' | 'manager' | 'employee';
    verificationMethod: 'video';
    taxNumber: string;
    consentAt: string;
    capturedLat?: number;
    capturedLng?: number;
    livenessNonce?: string;
  }): Promise<string> {
    const payload: Record<string, any> = {
      listing_id: params.listingId,
      user_id: params.userId,
      role: params.role,
      status: 'pending',
      verification_method: params.verificationMethod,
      tax_number: params.taxNumber,
      consent_at: params.consentAt,
    };
    if (params.capturedLat !== undefined) payload.captured_lat = params.capturedLat;
    if (params.capturedLng !== undefined) payload.captured_lng = params.capturedLng;
    if (params.livenessNonce !== undefined) payload.liveness_nonce = params.livenessNonce;

    const { data, error } = await supabase
      .from('listing_claims')
      .insert(payload)
      .select('id')
      .single();

    if (error) throw error;
    return data.id;
  }

  /**
   * Upload a local video file to the private bilinc-verification bucket.
   * Uses fetch → blob (React Native compatible) then Supabase storage upload.
   * After upload, updates the claim row with the storage path.
   * Returns the storage path.
   */
  static async uploadVerificationVideo(
    userId: string,
    claimId: string,
    fileUri: string
  ): Promise<string> {
    const path = `${userId}/${claimId}/video.mp4`;

    const response = await fetch(fileUri);
    const blob = await response.blob();

    const { error: uploadError } = await supabase.storage
      .from('bilinc-verification')
      .upload(path, blob, { contentType: 'video/mp4', upsert: true });

    if (uploadError) throw uploadError;

    // Update claim row with the storage path
    await supabase
      .from('listing_claims')
      .update({ verification_document_url: path })
      .eq('id', claimId);

    return path;
  }

  // ─── Tağşiş Facts (Supabase — unchanged) ─────────────────────────

  static async getTagsisFacts(limit = 10) {
    const { data, error } = await supabase
      .from('facts')
      .select(`
        *,
        listing:listings!facts_listing_id_fkey(name, slug),
        ${FACT_SOURCE_EMBED}
      `)
      .eq('category', 'safety')
      .eq('verification_status', 'verified')
      .eq('is_flagged', false)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return (data || []).map(flattenFactSource);
  }

  // ─── Utility ─────────────────────────────────────────────────────

  static generateSlug(text: string): string {
    // This matches the database function logic.
    // IMPORTANT: İ (U+0130) must be replaced BEFORE .toLowerCase() because
    // JS toLowerCase() converts İ → "i" + U+0307 (combining dot above), which
    // then becomes a stray dash when non-alphanumeric chars are stripped.
    return text
      .replace(/İ/g, 'i')
      .toLowerCase()
      .trim()
      .replace(/ı/g, 'i')
      .replace(/ğ/g, 'g')
      .replace(/Ğ/g, 'g')
      .replace(/ü/g, 'u')
      .replace(/Ü/g, 'u')
      .replace(/ş/g, 's')
      .replace(/Ş/g, 's')
      .replace(/ö/g, 'o')
      .replace(/Ö/g, 'o')
      .replace(/ç/g, 'c')
      .replace(/Ç/g, 'c')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-+/g, '-');
  }
}
