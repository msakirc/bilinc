"use client";
import { useTranslation } from "react-i18next";

// Supporting-evidence link for a COMMUNITY fact (callers gate on !fact.source —
// official facts carry a FactSourceBadge instead). Renders nothing when no
// evidence was provided.
//
// Security: evidence_url is user-supplied. It's already CHECK-constrained to
// http(s)://…≤2048 server-side (facts_evidence_url_valid), but we re-assert the
// http(s) scheme here as defence-in-depth (never emit a javascript:/data: href)
// and harden the outbound link with rel="noopener noreferrer nofollow".
export function FactEvidenceLink({ url, className }: { url?: string | null; className?: string }) {
  const { t } = useTranslation();
  if (!url || !/^https?:\/\//i.test(url)) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={"inline-flex items-center gap-1 hover:underline " + (className ?? "")}
      title={url}
    >
      <svg
        className="w-3.5 h-3.5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
        <path d="M15 3h6v6" />
        <path d="M10 14 21 3" />
      </svg>
      <span className="font-medium">{t("fact:evidence.view", { defaultValue: "Kanıt" })}</span>
    </a>
  );
}
