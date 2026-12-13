import type { CatalogListing, OwnerEdge } from './dynamodb';

/** One resolved ancestor in the ownership chain (self EXCLUDED), tier-labeled. */
export interface Ancestor {
  listingId: string;
  name: string;
  orgKind: string; // 'brand' | 'company' | 'holding'
}

// The current owner of an org = the edge with no end date (valid_to == null).
// Rank is NOT used — the Phase-1 probe found all observed ranks are 'normal'
// (design §12a). Multi-parent (JV) -> take the first current edge (UI deferred).
// No owners[0] fallback: if every edge has a real valid_to, ownership has fully
// ended → no current owner → no cascade (open-world: absent edge = no fact).
function currentOwnerId(node: CatalogListing): string | undefined {
  const owners: OwnerEdge[] = node.owners ?? [];
  const current = owners.find((o) => o.valid_to == null);
  return current?.owner_id || undefined;
}

// Next ancestor up from a node:
//  - product  -> its brand via parentId (true parent / breadcrumb edge)
//  - business -> its brand via brandId (dealer NAV edge; independent shop)
//  - brand/company/holding -> the current owner in its owners chain
function parentIdOf(node: CatalogListing): string | undefined {
  if (node.entityType === 'product' && node.parentId) return node.parentId;
  if (node.entityType === 'business' && node.brandId) return node.brandId;
  return currentOwnerId(node);
}

/**
 * Walk a listing's ownership ancestors (self EXCLUDED), nearest-first
 * (brand -> company -> holding). Depth-capped + visited-set guarded: the BUILD
 * resolver only breaks DIRECT 2-cycles, so a 3+ node bad-data cycle (A->B->C->A)
 * would loop here without this guard (design §5.4). Returns [] for the common
 * no-owner case (~88% of brands) so a listing with no parent renders as today.
 *
 * `getById` is a REQUIRED dependency (callers pass the raw dynamodb `getListing`;
 * tests pass a fake store). Keeping it out of a default keeps this module free of
 * any AWS import, so unit tests never construct the signer / Cognito client. Each
 * hop is one GetItem; depth-cap ≤4 keeps it cheap.
 */
export async function collectAncestors(
  listing: CatalogListing,
  getById: (id: string) => Promise<CatalogListing | null>,
  maxDepth = 4,
): Promise<Ancestor[]> {
  const out: Ancestor[] = [];
  const visited = new Set<string>([listing.id]);
  let currentId = parentIdOf(listing);
  let depth = 0;
  while (currentId && depth < maxDepth) {
    if (visited.has(currentId)) break; // cycle guard
    visited.add(currentId);
    const node = await getById(currentId);
    if (!node) break; // missing ancestor -> stop clean
    out.push({ listingId: node.id, name: node.name, orgKind: node.orgKind ?? 'brand' });
    currentId = parentIdOf(node);
    depth++;
  }
  return out;
}
