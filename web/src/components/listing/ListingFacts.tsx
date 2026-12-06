"use client";

import { Badge } from "@/components/ui/Badge";
import { VoteButtons } from "@/components/listing/VoteButtons";
import { ReportButton } from "@/components/moderation/ReportButton";
import { FactSourceBadge } from "@/components/fact/FactSourceBadge";
import { FactEvidenceLink } from "@/components/fact/FactEvidenceLink";
import { TierChip } from "@/components/ownership/TierChip";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useTranslation } from "react-i18next";
import { useFormat } from "@/i18n/format";
import type { Fact } from "@/lib/types";
import type { Tier } from "@/lib/ownership/tier";

interface ListingFactsProps {
  facts: Fact[];
}

function statusVariant(status: string): "verified" | "pending" | "disputed" | "default" {
  if (status === "verified") return "verified";
  if (status === "pending") return "pending";
  if (status === "disputed") return "disputed";
  return "default";
}

// icon glyph paired with the status badge so color is never the sole signal
function statusGlyph(status: string): string {
  if (status === "verified") return "✓";
  if (status === "disputed") return "⚖";
  return "•";
}

export function ListingFacts({ facts }: ListingFactsProps) {
  const { t } = useTranslation();
  const { formatRelativeDate } = useFormat();
  const { blocked, block } = useBlockedUsers();
  const visible = facts.filter((f) => !blocked.has(f.user_id));
  if (visible.length === 0) return null;

  return (
    <div className="space-y-4">
      {visible.map((fact) => (
        <div
          key={fact.id}
          id={`fact-${fact.id}`}
          className="flex flex-col bg-bilinc-surface border border-bilinc-border rounded-xl p-[18px] scroll-mt-24"
        >
          <div className="flex flex-wrap gap-2 mb-3">
            <Badge variant={statusVariant(fact.verification_status)}>
              {statusGlyph(fact.verification_status)}{" "}
              {t("common:verification." + fact.verification_status, { defaultValue: fact.verification_status })}
            </Badge>
            <Badge variant="default">
              {t("common:factCategory." + fact.category, { defaultValue: fact.category })}
            </Badge>
            {fact.sourceTier && (
              <TierChip tier={fact.sourceTier as Tier} name={fact.sourceName} />
            )}
          </div>
          <p className="text-[15px] font-medium text-bilinc-text">{fact.statement}</p>
          {fact.ownerResponse && (
            <div className="mt-3 border-l-2 border-bilinc-primary pl-3">
              <p className="mb-1 text-[10px] font-bold tracking-wide text-bilinc-primary">{t("business:ownerResponse")}</p>
              <p className="text-[13px] text-bilinc-text-secondary">{fact.ownerResponse}</p>
            </div>
          )}
          <div className="mt-3 flex items-center justify-between gap-3 pt-[13px] border-t border-bilinc-border">
            <div className="flex items-center gap-2 text-[13px] text-bilinc-text-tertiary">
              {fact.source ? (
                <FactSourceBadge source={fact.source} className="text-bilinc-verified" />
              ) : (
                fact.user && (
                  <span className="font-medium text-bilinc-text-secondary">
                    {fact.user.username}
                    <span className="ml-1 text-bilinc-text-tertiary">
                      · {t("common:credibility." + fact.user.credibility_level, { defaultValue: fact.user.credibility_level })}
                    </span>
                  </span>
                )
              )}
              <span>{formatRelativeDate(fact.created_at)}</span>
              {/* Supporting evidence — community facts only (official facts link
                  out via FactSourceBadge above). */}
              {!fact.source && <FactEvidenceLink url={fact.evidence_url} />}
            </div>
            <div className="flex items-center gap-1">
              {/* Report only community facts — official source-backed facts are not UGC. */}
              {!fact.source && (
                <ReportButton
                  contentType="fact"
                  contentId={fact.id}
                  authorId={fact.user_id}
                  authorName={fact.user?.username}
                  onBlocked={block}
                />
              )}
              <VoteButtons itemId={fact.id} itemType="fact" helpfulCount={fact.helpful_count} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
