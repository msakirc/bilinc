"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { TierChip } from "./TierChip";
import type { Tier } from "@/lib/ownership/tier";

export interface LadderNode {
  /** Stable key for React reconciliation. */
  key: string;
  /** Display name of this entity. */
  name: string;
  /** Ownership tier used to pick the icon and label. */
  tier: Tier;
  /** Internal path. When present, the node is rendered as a Next.js Link. */
  href?: string;
  /**
   * Marks the node that represents the page being viewed. Rendered as plain
   * highlighted text (no link) regardless of whether `href` is set.
   */
  isCurrent?: boolean;
}

interface OwnershipLadderProps {
  /**
   * Ordered top-down (ancestor first, current entity last).
   * The component renders them left-to-right with chevron separators.
   */
  nodes: LadderNode[];
}

/**
 * Horizontal breadcrumb showing the ownership chain for a catalog entity.
 *
 * - Nodes with `href` → Next.js Link (hover → bilinc-primary)
 * - Nodes with `isCurrent` or no `href` → plain highlighted span
 * - Self-hides when `nodes` is empty
 *
 * Uses TierChip with the node name so each step shows its tier glyph inline.
 */
export function OwnershipLadder({ nodes }: OwnershipLadderProps) {
  const { t } = useTranslation();
  if (nodes.length === 0) return null;

  return (
    <nav
      data-testid="ownership-ladder"
      aria-label={t("common:ownership.ladder")}
      className="flex flex-wrap items-center gap-1.5 text-sm"
    >
      {nodes.map((node, i) => (
        <span key={node.key} className="flex items-center gap-1.5">
          {/* Chevron separator — same path as CompanyRoster */}
          {i > 0 && (
            <span data-testid="ladder-sep" aria-hidden="true">
              <svg
                className="w-3 h-3 text-bilinc-text-tertiary shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9 18l6-6-6-6" />
              </svg>
            </span>
          )}

          {/* Node */}
          <span data-testid={`ladder-node-${node.key}`}>
            {node.href && !node.isCurrent ? (
              <Link
                href={node.href}
                className="hover:text-bilinc-primary transition-colors"
              >
                <TierChip tier={node.tier} name={node.name} />
              </Link>
            ) : (
              <span className="text-bilinc-primary">
                <TierChip tier={node.tier} name={node.name} />
              </span>
            )}
          </span>
        </span>
      ))}
    </nav>
  );
}
