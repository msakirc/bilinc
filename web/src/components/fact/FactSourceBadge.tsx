"use client";
import { useTranslation } from "react-i18next";
import { factSourceKey } from "@/lib/facts/sourceLabel";
import type { FactSource } from "@/lib/types";

// Attribution line for official/ministry facts: "Kaynak: <institution>", linking
// out to the ministry list when a source_url is present. Community-reported facts
// have no source and render username + credibility instead (see callers).
export function FactSourceBadge({
  source,
  className,
}: {
  source: FactSource;
  className?: string;
}) {
  const { t } = useTranslation();
  const key = factSourceKey(source.source) ?? "other";
  const label = t(`common:factSource.${key}`, {
    defaultValue: t("common:factSource.other"),
  });

  const inner = (
    <span className={"inline-flex items-center gap-1 " + (className ?? "")}>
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
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
      <span className="font-medium">
        {t("common:factSource.label")}: {label}
      </span>
    </span>
  );

  if (!source.source_url) return inner;
  return (
    <a
      href={source.source_url}
      target="_blank"
      rel="noopener noreferrer"
      className="hover:underline"
      title={label}
    >
      {inner}
    </a>
  );
}
