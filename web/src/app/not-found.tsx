"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Container } from "@/components/ui/Container";
import { EmptyState } from "@/components/ui/EmptyState";
import { buttonClasses } from "@/components/ui/buttonVariants";

/**
 * Root 404 UI. Shown for unmatched routes and `notFound()` calls. Rendered
 * within the root layout, so the I18nProvider is present and `t()` resolves.
 */
export default function NotFound() {
  const { t } = useTranslation("chrome");
  return (
    <Container className="py-20">
      <div className="mx-auto flex max-w-md flex-col items-center">
        <EmptyState title={t("notFound.title")} subtitle={t("notFound.subtitle")} icon="search" />
        <Link href="/" className={buttonClasses("primary", "md") + " mt-6"}>
          {t("notFound.home")}
        </Link>
      </div>
    </Container>
  );
}
