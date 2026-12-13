"use client";

import { useTranslation } from "react-i18next";
import { DEMO_MODE } from "@/lib/demo/flag";

// Site-wide notice for the public demo build: everything shown is fictional and
// accounts/posting are off. Renders nothing outside demo mode.
export function DemoBanner() {
  const { t } = useTranslation("common");
  if (!DEMO_MODE) return null;
  return (
    <div
      role="note"
      data-testid="demo-banner"
      className="w-full bg-amber-100 px-4 py-2 text-center text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-100 sm:text-sm"
    >
      {t("demo.banner")}
    </div>
  );
}
