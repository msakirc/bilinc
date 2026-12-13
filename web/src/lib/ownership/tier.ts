export type Tier = "holding" | "company" | "brand" | "product" | "business" | "work";

/**
 * Derive the display tier for a catalog node.
 *
 * Priority: orgKind (holding/company/brand) > entityType (product/business/work) > "brand"
 *
 * orgKind wins when present and recognised because company-graph nodes carry
 * explicit structural roles (Güç Holding is *always* a holding, not a brand even
 * if entityType disagrees). Unrecognised orgKind values (e.g. "dealer") fall
 * through to entityType so the caller gets a meaningful default.
 */
export function tierOf(node: {
  orgKind?: string | null;
  entityType?: string | null;
}): Tier {
  const o = node.orgKind;
  if (o === "holding" || o === "company" || o === "brand") return o;

  const e = node.entityType;
  if (e === "product" || e === "business" || e === "work") return e;

  return "brand";
}

/**
 * Maps each Tier to the i18n key in common:tier.<tier>.
 * Used by TierChip to resolve the label without knowing the namespace.
 */
export const TIER_I18N: Record<Tier, string> = {
  holding: "common:tier.holding",
  company: "common:tier.company",
  brand: "common:tier.brand",
  product: "common:tier.product",
  business: "common:tier.business",
  work: "common:tier.work",
};
