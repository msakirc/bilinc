"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { TierChip } from "@/components/ownership/TierChip";
import { tierOf } from "@/lib/ownership/tier";
import type { CatalogListingCard } from "@/lib/catalog/dynamodb";

interface CompanyRosterProps {
  /** Direct children of this company/holding node (via GSI4 reverse index). */
  subsidiaries: Pick<CatalogListingCard, "id" | "name" | "slug" | "entityType" | "orgKind">[];
}

/**
 * Subsidiary roster for company/holding listing pages.
 *
 * The parent chain (ancestors) now lives in the OwnershipLadder rendered above
 * the hero in page.tsx — CompanyRoster is subsidiaries-only.
 *
 * Self-hides when `subsidiaries` is empty so the page stays clean for leaf nodes.
 *
 * NOTE: subsidiary cards come from a GSI4-parent INCLUDE query whose projection does
 * NOT include orgKind (only name/slug/rating/totalReviews/photos). tierOf() receives
 * orgKind=undefined and falls back to entityType — graceful degradation. When the
 * GSI4 projection is widened to ALL, orgKind will flow through automatically.
 */
export function CompanyRoster({ subsidiaries }: CompanyRosterProps) {
  const { t } = useTranslation();

  if (subsidiaries.length === 0) return null;

  return (
    <div data-testid="company-roster-subsidiaries">
      <h2 className="text-[13px] font-semibold uppercase tracking-wider text-bilinc-text-tertiary mb-3">
        {t("business:company.subsidiaries")}
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {subsidiaries.map((s) => (
          <Link
            key={s.id}
            href={`/isletme/${s.id}`}
            className="block group rounded-xl border border-bilinc-border bg-bilinc-surface p-3 hover:shadow-sm hover:border-bilinc-primary/40 transition-all"
          >
            <p className="text-sm font-medium text-bilinc-text group-hover:text-bilinc-primary transition-colors line-clamp-2 mb-1">
              {s.name}
            </p>
            <TierChip tier={tierOf({ orgKind: s.orgKind, entityType: s.entityType })} size="sm" />
          </Link>
        ))}
      </div>
    </div>
  );
}
