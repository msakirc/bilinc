import { cache } from 'react';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  BatchGetCommand,
} from '@aws-sdk/lib-dynamodb';
import { fromCognitoIdentityPool } from '@aws-sdk/credential-providers';
import { AWS_REGION, COGNITO_IDENTITY_POOL_ID, DYNAMODB_TABLE } from '../aws/config';
import { DEMO_MODE } from '../demo/flag';
import { demoDdb } from '../demo/fakeCatalog';

// Browser port of mobile/src/services/dynamodb.ts. In the browser the AWS SDK
// ships a working fetch-based request handler by default, so — unlike RN — we
// don't force @smithy/fetch-http-handler. Credentials come from the same
// Cognito unauthenticated identity pool used by the search proxy.

// ─── Client ────────────────────────────────────────────────────────

// Reuse one client across module reloads. In dev, HMR re-evaluates this module
// on every edit; a fresh DynamoDBClient each time leaks the previous client's
// undici sockets until the process saturates and ALL outbound fetch stalls
// (which wedges every catalog/search route). Caching on globalThis keeps a
// single client. Harmless in prod (the module evaluates once anyway).
const _g = globalThis as unknown as { __bilincDdb?: DynamoDBDocumentClient };

// Demo build: an in-memory serving table stands in for DynamoDB (no AWS calls).
const ddb: Pick<DynamoDBDocumentClient, 'send'> = DEMO_MODE
  ? (demoDdb as unknown as Pick<DynamoDBDocumentClient, 'send'>)
  : _g.__bilincDdb ??
  (_g.__bilincDdb = DynamoDBDocumentClient.from(
    new DynamoDBClient({
      region: AWS_REGION,
      // Bound every request + cap retries so a slow/unreachable endpoint fails
      // fast into the empty/error UI instead of hanging the Next route
      // (mirrors fetchWithTimeout on the search-proxy path).
      maxAttempts: 2,
      requestHandler: { requestTimeout: 8000, connectionTimeout: 4000 },
      credentials: fromCognitoIdentityPool({
        identityPoolId: COGNITO_IDENTITY_POOL_ID,
        clientConfig: { region: AWS_REGION },
      }),
    }),
    { marshallOptions: { removeUndefinedValues: true } },
  ));

// ─── RAW types (returned as-is, NOT mapped to web's domain types) ──

export interface OwnerEdge {
  owner_id?: string;
  owner_wikidata?: string;
  edge_kind?: string;
  proportion?: number | null;
  valid_from?: string | null;
  valid_to?: string | null;
  rank?: string;
}

export interface CatalogListing {
  id: string;
  name: string;
  slug: string;
  entityType: 'business' | 'product' | 'brand';
  status: string;
  description?: string;
  cityCode?: string;
  districtId?: number;
  /** District NAME carried on serving items (the catalog has no numeric id). */
  district?: string;
  addressLine?: string;
  latitude?: number;
  longitude?: number;
  rating: number;
  totalReviews: number;
  source?: string;
  sourceId?: string;
  parentId?: string;
  orgKind?: string;
  owners?: OwnerEdge[];
  brandId?: string;
  createdAt: string;
  updatedAt?: string;
  contacts?: Record<string, string>;
  hours?: Array<{ day: number; open?: string; close?: string; closed?: boolean }>;
  photos?: Array<{ url: string; primary?: boolean; source?: string }>;
  categories?: Array<{ slug: string; primary?: boolean }>;
  productData?: {
    barcode?: string;
    allBarcodes?: string[];
    brand?: string;
    nutriscore?: string;
    novaGroup?: number;
    ingredients?: string;
    imageUrl?: string;
  };
}

export interface CatalogListingCard {
  id: string;
  name: string;
  slug: string;
  entityType: string;
  /** Structural role override (holding/company/brand). Wins over entityType in
   * tierOf() when present. Not projected in all GSIs (e.g. GSI4-parent uses
   * INCLUDE without orgKind), so may be undefined on cards from index queries. */
  orgKind?: string;
  cityCode?: string;
  /** District NAME (serving-item locality label) — undefined when uncoded. */
  district?: string;
  rating: number;
  totalReviews: number;
  photos?: Array<{ url: string; primary?: boolean }>;
}

type DynamoKey = Record<string, unknown>;

// ─── Helpers ───────────────────────────────────────────────────────

function parseListing(raw: Record<string, unknown>): CatalogListing {
  const item = raw as {
    PK: string; parentId?: string; brandId?: string;
    rating?: unknown; totalReviews?: unknown; latitude?: unknown; longitude?: unknown;
  };
  return {
    ...raw,
    id: item.PK.replace('L#', ''),
    parentId: item.parentId?.replace('L#', '') || undefined,
    brandId: item.brandId?.replace('L#', '') || undefined,
    rating: Number(item.rating || 0),
    totalReviews: Number(item.totalReviews || 0),
    latitude: item.latitude != null ? Number(item.latitude) : undefined,
    longitude: item.longitude != null ? Number(item.longitude) : undefined,
  } as CatalogListing;
}

function parseCard(raw: Record<string, unknown>): CatalogListingCard {
  const item = raw as {
    PK: string; name: string; slug: string; entityType: string; orgKind?: string;
    cityCode?: string; district?: string;
    rating?: unknown; totalReviews?: unknown; photos?: Array<{ url: string; primary?: boolean }>;
  };
  return {
    id: item.PK.replace('L#', ''),
    name: item.name,
    slug: item.slug,
    entityType: item.entityType,
    orgKind: item.orgKind,
    cityCode: item.cityCode,
    district: item.district,
    rating: Number(item.rating || 0),
    totalReviews: Number(item.totalReviews || 0),
    photos: item.photos,
  };
}

// ─── Queries ───────────────────────────────────────────────────────

/**
 * Get a single listing by ID.
 * DynamoDB: GetItem PK=L#<id> SK=META
 *
 * Wrapped with React cache() so getListingSeo + getListingContent + the ancestor
 * walk all share one GetItem per id within a single server request.
 * cache() is a no-op dedupe outside RSC scope (safe in API routes/tests).
 */
export const getListing = cache(async (id: string): Promise<CatalogListing | null> => {
  const resp = await ddb.send(
    new GetCommand({
      TableName: DYNAMODB_TABLE,
      Key: { PK: `L#${id}`, SK: 'META' },
    }),
  );
  return resp.Item ? parseListing(resp.Item) : null;
});

/**
 * Browse listings by category, sorted by rating (descending via inverted SK).
 * DynamoDB: Query GSI1-category, PK=CAT#<slug>
 */
export async function browseByCategory(
  categorySlug: string,
  limit = 20,
  startKey?: DynamoKey,
): Promise<{ items: CatalogListingCard[]; lastKey?: DynamoKey }> {
  const resp = await ddb.send(
    new QueryCommand({
      TableName: DYNAMODB_TABLE,
      IndexName: 'GSI1-category',
      KeyConditionExpression: 'GSI1PK = :pk',
      ExpressionAttributeValues: { ':pk': `CAT#${categorySlug}` },
      Limit: limit,
      ExclusiveStartKey: startKey,
    }),
  );
  return {
    items: (resp.Items || []).map(parseCard),
    lastKey: resp.LastEvaluatedKey,
  };
}

/**
 * Browse all listings in a city (across categories), for the city hub page.
 * DynamoDB: Query GSI2-city, PK=CITY#<code> (no SK prefix). Only geo-coded
 * entities (businesses) live in GSI2 — products/brands have no city — so this
 * returns businesses; callers still filter by entityType defensively.
 */
export async function browseByCity(
  cityCode: string,
  limit = 24,
  startKey?: DynamoKey,
): Promise<{ items: CatalogListingCard[]; lastKey?: DynamoKey }> {
  const resp = await ddb.send(
    new QueryCommand({
      TableName: DYNAMODB_TABLE,
      IndexName: 'GSI2-city',
      KeyConditionExpression: 'GSI2PK = :pk',
      ExpressionAttributeValues: { ':pk': `CITY#${cityCode}` },
      Limit: limit,
      ExclusiveStartKey: startKey,
    }),
  );
  return {
    items: (resp.Items || []).map(parseCard),
    lastKey: resp.LastEvaluatedKey,
  };
}

/**
 * Browse listings by city + category, sorted by rating.
 * DynamoDB: Query GSI2-city, PK=CITY#<code>, SK begins_with CAT#<slug>#R#
 */
export async function browseByCityCategory(
  cityCode: string,
  categorySlug: string,
  limit = 20,
  startKey?: DynamoKey,
): Promise<{ items: CatalogListingCard[]; lastKey?: DynamoKey }> {
  const resp = await ddb.send(
    new QueryCommand({
      TableName: DYNAMODB_TABLE,
      IndexName: 'GSI2-city',
      KeyConditionExpression: 'GSI2PK = :pk AND begins_with(GSI2SK, :prefix)',
      ExpressionAttributeValues: {
        ':pk': `CITY#${cityCode}`,
        ':prefix': `CAT#${categorySlug}#R#`,
      },
      Limit: limit,
      ExclusiveStartKey: startKey,
    }),
  );
  return {
    items: (resp.Items || []).map(parseCard),
    lastKey: resp.LastEvaluatedKey,
  };
}

/**
 * Get recently added listings by entity type.
 * DynamoDB: Query GSI3-type, PK=TYPE#<type>, ScanIndexForward=false (newest first)
 */
export async function getRecentByType(
  entityType: string,
  limit = 20,
): Promise<CatalogListingCard[]> {
  const resp = await ddb.send(
    new QueryCommand({
      TableName: DYNAMODB_TABLE,
      IndexName: 'GSI3-type',
      KeyConditionExpression: 'GSI3PK = :pk',
      ExpressionAttributeValues: { ':pk': `TYPE#${entityType}` },
      ScanIndexForward: false,
      Limit: limit,
    }),
  );
  // The entity type is implied by the GSI3 partition (TYPE#<type>) but isn't
  // always stored as a top-level item attribute, so backfill it from the query
  // key — otherwise cards come back with entityType undefined and the UI badge
  // renders the raw i18n key.
  return (resp.Items || [])
    .map(parseCard)
    .map((c) => ({ ...c, entityType: c.entityType || entityType }));
}

export interface PopularBrand extends CatalogListingCard {
  productCount: number;
}

/**
 * Count the products/branches under a brand.
 * DynamoDB: Query GSI4-parent, PK=PARENT#L#<brandId>, Select=COUNT.
 * Counts the first result page only (DynamoDB caps a COUNT page at 1MB of
 * scanned keys) — fine as a ranking signal for a homepage rail, not an exact
 * catalog tally.
 */
export async function getBrandProductCount(brandId: string): Promise<number> {
  const resp = await ddb.send(
    new QueryCommand({
      TableName: DYNAMODB_TABLE,
      IndexName: 'GSI4-parent',
      KeyConditionExpression: 'GSI4PK = :pk',
      ExpressionAttributeValues: { ':pk': `PARENT#L#${brandId}` },
      Select: 'COUNT',
    }),
  );
  return resp.Count ?? 0;
}

/**
 * Brands ranked as a "popular" rail: most products first, then engagement.
 *
 * The catalog has no popularity index, so we pull a recent-brands candidate
 * pool from GSI3-type and rank it by child-product count (the user-facing
 * "most products" signal), tie-broken by review count / rating. Brands with no
 * products are dropped, so the rail self-hides until the catalog carries brands
 * with products — no nonsense rows. `candidatePool` bounds the COUNT fan-out.
 */
export async function getPopularBrands(
  limit = 8,
  candidatePool = 60,
): Promise<PopularBrand[]> {
  const brands = await getRecentByType('brand', candidatePool);
  const counted = await Promise.all(
    brands.map(async (b) => ({
      ...b,
      productCount: await getBrandProductCount(b.id),
    })),
  );
  return counted
    .filter((b) => b.productCount > 0)
    .sort(
      (a, b) =>
        b.productCount - a.productCount ||
        b.totalReviews - a.totalReviews ||
        b.rating - a.rating,
    )
    .slice(0, limit);
}

/**
 * Get products/branches belonging to a brand/company.
 * DynamoDB: Query GSI4-parent, PK=PARENT#L#<brandId>
 */
export async function getBrandProducts(
  brandId: string,
  limit = 50,
): Promise<CatalogListingCard[]> {
  const resp = await ddb.send(
    new QueryCommand({
      TableName: DYNAMODB_TABLE,
      IndexName: 'GSI4-parent',
      KeyConditionExpression: 'GSI4PK = :pk',
      ExpressionAttributeValues: { ':pk': `PARENT#L#${brandId}` },
      Limit: limit,
    }),
  );
  return (resp.Items || []).map(parseCard);
}

/**
 * Batch-get listing CARDS by IDs (hydrating a ranked id list, e.g. trending).
 * Same serving META item as batchGetListings, projected to the lighter card
 * shape. BatchGetItem does NOT preserve request order and silently omits
 * missing keys, so callers that need score order must re-order by id.
 *
 * Robustness guarantees:
 *  - Deduplicates input ids (first-occurrence order) before building Keys so
 *    DynamoDB never sees duplicate {PK,SK} entries (→ ValidationException).
 *  - Retries UnprocessedKeys up to MAX_UNPROCESSED_RETRIES times per chunk,
 *    accumulating all returned items (throttle / 16MB response window safety).
 */
const MAX_UNPROCESSED_RETRIES = 3;

export async function batchGetCards(ids: string[]): Promise<CatalogListingCard[]> {
  if (ids.length === 0) return [];

  // Fix 1: dedupe ids preserving first-occurrence order.
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }

  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += 100) {
    chunks.push(unique.slice(i, i + 100));
  }

  const results: CatalogListingCard[] = [];
  for (const chunk of chunks) {
    // Fix 2: retry UnprocessedKeys up to MAX_UNPROCESSED_RETRIES times.
    let requestItems: Record<string, { Keys: Array<Record<string, unknown>> }> = {
      [DYNAMODB_TABLE]: {
        Keys: chunk.map((id) => ({ PK: `L#${id}`, SK: 'META' })),
      },
    };

    let retries = 0;
    while (true) {
      const resp = await ddb.send(
        new BatchGetCommand({ RequestItems: requestItems }),
      );
      const items = resp.Responses?.[DYNAMODB_TABLE] || [];
      results.push(...items.map(parseCard));

      const unprocessed = resp.UnprocessedKeys;
      if (!unprocessed || Object.keys(unprocessed).length === 0) break;
      if (retries >= MAX_UNPROCESSED_RETRIES) break;

      requestItems = unprocessed as typeof requestItems;
      retries++;
    }
  }

  return results;
}

/**
 * Batch-get full listing items by IDs. Chunks into groups of 100
 * (DynamoDB BatchGetItem limit).
 */
export async function batchGetListings(ids: string[]): Promise<CatalogListing[]> {
  if (ids.length === 0) return [];

  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) {
    chunks.push(ids.slice(i, i + 100));
  }

  const results: CatalogListing[] = [];

  for (const chunk of chunks) {
    const resp = await ddb.send(
      new BatchGetCommand({
        RequestItems: {
          [DYNAMODB_TABLE]: {
            Keys: chunk.map((id) => ({ PK: `L#${id}`, SK: 'META' })),
          },
        },
      }),
    );
    const items = resp.Responses?.[DYNAMODB_TABLE] || [];
    results.push(...items.map(parseListing));
  }

  return results;
}
