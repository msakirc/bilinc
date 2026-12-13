"use client";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { FactSourceBadge } from "@/components/fact/FactSourceBadge";
import { ReportButton } from "@/components/moderation/ReportButton";
import type { Fact } from "@/lib/types";

// `ongoing` mutes a still-active but no-longer-fresh alert (philosophy "C"):
// it keeps the band fed when the ministry feed is quiet, without lying that
// the item is new.
export function AlertCard({ fact, ongoing = false }: { fact: Fact; ongoing?: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      className={
        ongoing
          ? "rounded-xl p-4 border border-bilinc-border border-l-4 border-l-bilinc-alert/40 bg-bilinc-surface"
          : "rounded-xl p-4 border border-bilinc-alert/30 border-l-4 border-l-bilinc-alert bg-bilinc-alert-soft"
      }
    >
      <span
        className={
          "inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide " +
          (ongoing ? "text-bilinc-text-tertiary" : "text-bilinc-alert")
        }
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path d="M12 9v4M12 17h.01M10.3 3.9L2.1 18a2 2 0 001.7 3h16.4a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" />
        </svg>
        {t(`common:factCategory.${fact.category}`, { defaultValue: fact.category })}
        {ongoing && (
          <span className="ml-1 font-semibold normal-case tracking-normal text-bilinc-text-tertiary">
            · {t("home:safetyAlerts.ongoing")}
          </span>
        )}
      </span>
      <p className="text-sm font-semibold text-bilinc-text mt-2">{fact.statement}</p>
      {fact.listing?.name && (
        <Link href={`/isletme/${fact.listing_id}`} className="block text-sm text-bilinc-text-secondary mt-1 hover:underline">
          {fact.listing.name}
        </Link>
      )}
      <div className="mt-3 flex items-center justify-between gap-2 text-xs text-bilinc-alert/80">
        {fact.source ? (
          <FactSourceBadge source={fact.source} />
        ) : (
          // Source-less = community UGC. It must NOT claim official government
          // data; attribute it as a community report and let it be reported.
          <span className="inline-flex items-center gap-1.5 text-bilinc-text-tertiary">
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-2.13a4 4 0 10-4-4 4 4 0 004 4z" />
            </svg>
            {t("home:safetyAlerts.community")}
          </span>
        )}
        {!fact.source && (
          <ReportButton contentType="fact" contentId={fact.id} authorId={fact.user_id} />
        )}
      </div>
    </div>
  );
}
