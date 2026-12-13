"use client";

import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { buttonClasses } from "@/components/ui/buttonVariants";

/**
 * "Can't find it? Suggest a missing listing" call-to-action.
 * Rendered under search / category empty states so a no-results dead-end becomes
 * the front door to the listing-suggestion flow (/kayit-oner).
 */
export function SuggestListingCta() {
  const router = useRouter();
  const { t } = useTranslation();

  return (
    <div className="mt-5 flex flex-col items-center gap-3 text-center">
      <p className="text-sm text-bilinc-text-secondary">{t("suggest:cta.missing")}</p>
      <button
        type="button"
        data-testid="suggest-listing-cta"
        onClick={() => router.push("/kayit-oner")}
        className={buttonClasses("outline", "md")}
      >
        {t("suggest:cta.action")}
      </button>
    </div>
  );
}
