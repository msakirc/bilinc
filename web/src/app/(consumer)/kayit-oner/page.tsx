"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { DatabaseService } from "@/lib/database";
import { Container } from "@/components/ui/Container";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { Spinner } from "@/components/ui/Spinner";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { useAuthStore } from "@/store/auth";
import type { City } from "@/lib/types";

type EntityType = "business" | "product" | "brand";
const ENTITY_TYPES: EntityType[] = ["business", "product", "brand"];

export default function SuggestListingPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const { user, initialized, initialize } = useAuthStore();

  const [name, setName] = useState("");
  const [entityType, setEntityType] = useState<EntityType>("business");
  const [cityCode, setCityCode] = useState("");
  const [categoryHint, setCategoryHint] = useState("");
  const [note, setNote] = useState("");
  const [cities, setCities] = useState<City[]>([]);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    initialize();
  }, [initialize]);

  useEffect(() => {
    if (initialized && !user) {
      router.replace("/giris");
    }
  }, [initialized, user, router]);

  useEffect(() => {
    DatabaseService.getCities().then(setCities).catch(() => {});
  }, []);

  const cityRequired = entityType === "business";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (name.trim().length < 2) {
      setError(t("suggest:validation.nameTooShort"));
      return;
    }
    if (cityRequired && !cityCode) {
      setError(t("suggest:validation.cityRequired"));
      return;
    }

    setSubmitting(true);
    try {
      await DatabaseService.submitListingSuggestion({
        name: name.trim(),
        entityType,
        cityCode: cityRequired ? cityCode : null,
        categoryHint,
        note,
      });
      setDone(true);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === "23505") setError(t("suggest:error.duplicate"));
      else if (code === "53400") setError(t("suggest:error.tooMany"));
      else setError(t("suggest:error.body"));
    } finally {
      setSubmitting(false);
    }
  }

  if (!initialized) return <LoadingSpinner message={t("common:status.loading")} />;
  if (!user) return null;

  if (done) {
    return (
      <Container>
        <div className="max-w-xl mx-auto py-12 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-bilinc-verified/10">
            <svg className="h-7 w-7 text-bilinc-verified" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h1 className="mt-5 font-serif text-2xl font-semibold tracking-tight text-bilinc-text">
            {t("suggest:success.title")}
          </h1>
          <p className="mt-2 text-bilinc-text-secondary">{t("suggest:success.body")}</p>
          <button
            type="button"
            onClick={() => router.push("/")}
            className={buttonClasses("primary", "lg") + " mt-6"}
          >
            {t("suggest:success.done")}
          </button>
        </div>
      </Container>
    );
  }

  return (
    <Container>
      <div className="max-w-2xl mx-auto py-8 md:py-10">
        <h1 className="font-serif text-2xl md:text-3xl font-semibold tracking-tight text-bilinc-text">
          {t("suggest:title")}
        </h1>
        <p className="mt-2 text-bilinc-text-secondary">{t("suggest:subtitle")}</p>

        <form
          onSubmit={handleSubmit}
          className="mt-6 bg-bilinc-surface border border-bilinc-border rounded-2xl p-6 md:p-8 space-y-6"
        >
          {/* Name */}
          <div>
            <label htmlFor="suggest-name" className="block text-sm font-medium text-bilinc-text mb-2">
              {t("suggest:form.name")}
            </label>
            <input
              id="suggest-name"
              data-testid="suggest-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={200}
              placeholder={t("suggest:form.namePlaceholder")}
              className="w-full rounded-xl border border-bilinc-border bg-bilinc-bg px-4 py-3 text-bilinc-text placeholder:text-bilinc-text-tertiary focus:border-bilinc-primary focus:outline-none"
            />
          </div>

          {/* Type */}
          <div>
            <span className="block text-sm font-medium text-bilinc-text mb-2">{t("suggest:form.type")}</span>
            <div className="flex flex-wrap gap-2">
              {ENTITY_TYPES.map((tp) => (
                <button
                  key={tp}
                  type="button"
                  data-testid={`suggest-type-${tp}`}
                  onClick={() => setEntityType(tp)}
                  className={
                    entityType === tp
                      ? buttonClasses("primary", "sm")
                      : buttonClasses("outline", "sm")
                  }
                >
                  {t("suggest:type." + tp)}
                </button>
              ))}
            </div>
          </div>

          {/* City (businesses only) */}
          {cityRequired && (
            <div>
              <label htmlFor="suggest-city" className="block text-sm font-medium text-bilinc-text mb-2">
                {t("suggest:form.city")}
              </label>
              <select
                id="suggest-city"
                data-testid="suggest-city"
                value={cityCode}
                onChange={(e) => setCityCode(e.target.value)}
                className="w-full rounded-xl border border-bilinc-border bg-bilinc-bg px-4 py-3 text-bilinc-text focus:border-bilinc-primary focus:outline-none"
              >
                <option value="">{t("suggest:form.cityPlaceholder")}</option>
                {cities.map((c) => (
                  <option key={c.code} value={c.code}>{c.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* Category hint */}
          <div>
            <label htmlFor="suggest-category" className="block text-sm font-medium text-bilinc-text mb-2">
              {t("suggest:form.categoryOptional")}
            </label>
            <input
              id="suggest-category"
              data-testid="suggest-category"
              type="text"
              value={categoryHint}
              onChange={(e) => setCategoryHint(e.target.value)}
              maxLength={120}
              placeholder={t("suggest:form.categoryPlaceholder")}
              className="w-full rounded-xl border border-bilinc-border bg-bilinc-bg px-4 py-3 text-bilinc-text placeholder:text-bilinc-text-tertiary focus:border-bilinc-primary focus:outline-none"
            />
          </div>

          {/* Note */}
          <div>
            <label htmlFor="suggest-note" className="block text-sm font-medium text-bilinc-text mb-2">
              {t("suggest:form.noteOptional")}
            </label>
            <textarea
              id="suggest-note"
              data-testid="suggest-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              rows={4}
              placeholder={t("suggest:form.notePlaceholder")}
              className="w-full rounded-xl border border-bilinc-border bg-bilinc-bg px-4 py-3 text-bilinc-text placeholder:text-bilinc-text-tertiary focus:border-bilinc-primary focus:outline-none resize-none"
            />
          </div>

          {error && <p role="alert" className="text-sm text-bilinc-disputed">{error}</p>}

          <div className="flex gap-3">
            <button
              type="submit"
              data-testid="suggest-submit"
              disabled={submitting}
              className={buttonClasses("primary", "lg") + " flex-1 inline-flex items-center justify-center gap-2"}
            >
              {submitting && <Spinner />}
              {submitting ? t("suggest:form.submitting") : t("suggest:form.submit")}
            </button>
            <button
              type="button"
              onClick={() => router.back()}
              className={buttonClasses("outline", "lg")}
            >
              {t("common:actions.cancel")}
            </button>
          </div>
        </form>
      </div>
    </Container>
  );
}
