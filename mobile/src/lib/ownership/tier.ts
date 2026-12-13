export type Tier = "holding" | "company" | "brand" | "product" | "business" | "work";

/**
 * Resolve the display tier for a catalog node.
 * orgKind (corporate-hierarchy marker) takes priority over entityType.
 * Falls back to "brand" for unknown/absent values.
 */
export function tierOf(node: { orgKind?: string | null; entityType?: string | null }): Tier {
  const o = node.orgKind;
  if (o === "holding" || o === "company" || o === "brand") return o;
  const e = node.entityType;
  if (e === "product" || e === "business" || e === "work") return e;
  return "brand";
}

export const TIER_I18N: Record<Tier, string> = {
  holding: "common:tier.holding",
  company: "common:tier.company",
  brand: "common:tier.brand",
  product: "common:tier.product",
  business: "common:tier.business",
  work: "common:tier.work",
};

export const TIER_ICON: Record<Tier, string> = {
  holding: "git-network-outline",
  company: "business-outline",
  brand: "pricetag-outline",
  product: "cube-outline",
  business: "storefront-outline",
  work: "musical-notes-outline",
};
