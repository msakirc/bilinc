import type { CatalogListing, OwnerEdge } from "./dynamodb";

/** One resolved ancestor in the ownership chain (self EXCLUDED), tier-labeled. */
export interface Ancestor {
  listingId: string;
  name: string;
  orgKind: string;
}

// No `?? owners[0]` fallback: all-ended edges = no current owner = no cascade
// (open-world), never the most-recent expired parent. Loose `== null` also
// catches an omitted valid_to. Multi-parent (JV) -> first current edge.
function currentOwnerId(node: CatalogListing): string | undefined {
  const owners: OwnerEdge[] = node.owners ?? [];
  const current = owners.find((o) => o.valid_to == null);
  return current?.owner_id || undefined;
}

function parentIdOf(node: CatalogListing): string | undefined {
  if (node.entityType === "product" && node.parentId) return node.parentId;
  if (node.entityType === "business" && node.brandId) return node.brandId;
  return currentOwnerId(node);
}

/**
 * Walk a listing's ownership ancestors (self EXCLUDED), nearest-first. Depth-capped
 * + visited-set guarded (the build resolver only breaks 2-cycles; a 3+ node bad-data
 * cycle would loop here — design §5.4). Returns [] for the common no-owner case.
 * `getById` is REQUIRED (callers pass the server-only dynamodb `getListing`; tests
 * pass a fake store) so this module carries no AWS import.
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
    if (visited.has(currentId)) break;
    visited.add(currentId);
    const node = await getById(currentId);
    if (!node) break;
    out.push({ listingId: node.id, name: node.name, orgKind: node.orgKind ?? "brand" });
    currentId = parentIdOf(node);
    depth++;
  }
  return out;
}
