"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Container } from "@/components/ui/Container";
import { EmptyState } from "@/components/ui/EmptyState";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { captureException } from "@/lib/crashReporting";

/**
 * Shared fallback UI for App Router `error.tsx` boundaries. Rendered inside the
 * root layout (so the I18nProvider is present and `t()` resolves). Keep the
 * markup dependency-light — it must render even when a page subtree threw.
 */
export function RouteError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry?: () => void;
}) {
  const { t } = useTranslation("chrome");

  useEffect(() => {
    // Forward to Sentry (no-op→console.error when no DSN). digest matches the
    // server-side log entry.
    captureException(error, { digest: error.digest, boundary: "route" });
  }, [error]);

  return (
    <Container className="py-20">
      <div className="mx-auto flex max-w-md flex-col items-center">
        <EmptyState title={t("error.title")} subtitle={t("error.subtitle")} icon="info" />
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {retry && (
            <button type="button" onClick={() => retry()} className={buttonClasses("primary", "md")}>
              {t("error.retry")}
            </button>
          )}
          <Link href="/" className={buttonClasses("outline", "md")}>
            {t("error.home")}
          </Link>
        </div>
      </div>
    </Container>
  );
}
