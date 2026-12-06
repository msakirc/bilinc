"use client";

import { useTranslation } from "react-i18next";
import { TIER_I18N, type Tier } from "@/lib/ownership/tier";
import { TierIcon } from "@/lib/ownership/TierIcon";

interface TierChipProps {
  tier: Tier;
  /** Optional business/entity name rendered after the tier label. */
  name?: string;
  size?: "sm" | "md";
}

/**
 * Muted badge showing the ownership tier (holding/company/brand/…) with an
 * inline icon. Optionally displays an entity name after a separator dot.
 *
 * Visual style mirrors Badge variant="default":
 *   bg-bilinc-surface-secondary text-bilinc-text-secondary
 */
export function TierChip({ tier, name, size = "sm" }: TierChipProps) {
  const { t } = useTranslation();

  const sizeClasses =
    size === "sm"
      ? "px-[9px] py-[3px] text-[11px] font-semibold gap-1"
      : "px-3 py-1 text-sm font-medium gap-1.5";

  const iconClass = size === "sm" ? "w-3 h-3 shrink-0" : "w-3.5 h-3.5 shrink-0";

  return (
    <span
      data-testid={`tier-chip-${tier}`}
      className={`inline-flex items-center rounded-md bg-bilinc-surface-secondary text-bilinc-text-secondary ${sizeClasses}`}
    >
      <TierIcon tier={tier} className={iconClass} />
      <span>{t(TIER_I18N[tier])}</span>
      {name && (
        <>
          <span aria-hidden="true">·</span>
          <span className="font-normal">{name}</span>
        </>
      )}
    </span>
  );
}
