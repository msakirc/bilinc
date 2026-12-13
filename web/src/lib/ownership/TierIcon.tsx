"use client";

import type { Tier } from "./tier";

/**
 * One minimal inline SVG per tier. All share the same stroke style from
 * CompanyRoster so they blend with existing iconography.
 *
 * Default size: w-3 h-3 (12 px) so they sit inline with badge text.
 */
export function TierIcon({
  tier,
  className = "w-3 h-3",
}: {
  tier: Tier;
  className?: string;
}) {
  const shared = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className,
    "aria-hidden": true as const,
  };

  switch (tier) {
    case "holding":
      // Network nodes — three circles connected by lines
      return (
        <svg {...shared}>
          <circle cx="12" cy="5" r="2" />
          <circle cx="5" cy="19" r="2" />
          <circle cx="19" cy="19" r="2" />
          <line x1="12" y1="7" x2="5" y2="17" />
          <line x1="12" y1="7" x2="19" y2="17" />
        </svg>
      );

    case "company":
      // Building / office tower
      return (
        <svg {...shared}>
          <rect x="3" y="3" width="18" height="18" rx="1" />
          <path d="M9 21V9h6v12" />
          <line x1="9" y1="3" x2="9" y2="9" />
          <line x1="15" y1="3" x2="15" y2="9" />
        </svg>
      );

    case "brand":
      // Tag / label glyph
      return (
        <svg {...shared}>
          <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
          <line x1="7" y1="7" x2="7.01" y2="7" />
        </svg>
      );

    case "product":
      // Box / cube
      return (
        <svg {...shared}>
          <polyline points="21 8 21 21 3 21 3 8" />
          <rect x="1" y="3" width="22" height="5" />
          <line x1="10" y1="12" x2="14" y2="12" />
        </svg>
      );

    case "business":
      // Storefront
      return (
        <svg {...shared}>
          <path d="M3 9l1-6h16l1 6" />
          <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
          <line x1="3" y1="21" x2="21" y2="21" />
          <line x1="3" y1="13" x2="3" y2="21" />
          <line x1="21" y1="13" x2="21" y2="21" />
          <rect x="9" y="13" width="6" height="8" />
        </svg>
      );

    case "work":
      // Music note
      return (
        <svg {...shared}>
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
        </svg>
      );

    default:
      // Defensive guard — orgKind is DB-constrained so this should never fire,
      // but a missing default would crash React with "nothing returned from render".
      return null;
  }
}
