"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { DatabaseService } from "@/lib/database";
import { isContributionLocked, isLockError } from "@/lib/contributions";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { Container } from "@/components/ui/Container";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { Spinner } from "@/components/ui/Spinner";
import { TierChip } from "@/components/ownership/TierChip";
import { tierOf } from "@/lib/ownership/tier";
import { useAuthStore } from "@/store/auth";
import { useTranslation } from "react-i18next";
import type { Listing, FactCategory } from "@/lib/types";

const FACT_CATEGORIES: FactCategory[] = [
  "safety", "health", "quality", "legal", "environmental", "abuse", "labor", "other",
];

type TierOption = { listingId: string; name: string; orgKind?: string; entityType?: string };

function ReportFactForm() {
  const { t } = useTranslation();
  const params = useParams<{ id: string }>();
  const id = params.id;
  const searchParams = useSearchParams();
  const editId = searchParams.get("factId");
  const isEditing = !!editId;
  const router = useRouter();
  const { user, initialized, initialize } = useAuthStore();

  const [listing, setListing] = useState<Listing | null>(null);
  const [category, setCategory] = useState<string>("");
  const [statement, setStatement] = useState("");
  const [evidence, setEvidence] = useState("");
  const [truthGuarantee, setTruthGuarantee] = useState(false);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tierOptions, setTierOptions] = useState<TierOption[]>([]);
  const [selectedListingId, setSelectedListingId] = useState(id);
  // Prefill exactly once — the effect below lists `t` (for error strings), whose
  // identity flips on a language toggle; without this guard a mid-edit toggle
  // would re-fetch and clobber the user's unsaved field values.
  const prefilled = useRef(false);

  useEffect(() => {
    initialize();
  }, [initialize]);

  useEffect(() => {
    if (initialized && !user) {
      router.replace("/giris");
    }
  }, [initialized, user, router]);

  useEffect(() => {
    if (!id) return;
    DatabaseService.getListing(id)
      .then(setListing)
      .catch(() => {});
  }, [id]);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    fetch(`/api/catalog/ancestors?id=${encodeURIComponent(id)}`)
      .then((r) => r.json())
      .then((d: { node: TierOption | null; ancestors?: TierOption[] }) => {
        if (!alive || !d.node) return;
        setTierOptions([d.node, ...(d.ancestors ?? [])]);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [id]);

  // Edit mode: prefill from the existing fact; re-check the edit-lock on load.
  useEffect(() => {
    if (!editId) { setLoading(false); return; }
    if (prefilled.current) return;
    prefilled.current = true;
    DatabaseService.getFact(editId)
      .then((f) => {
        if (!f) { setLocked(true); setError(t("fact:error.genericWeb")); return; }
        setStatement(f.statement ?? "");
        setCategory(f.category ?? "");
        setEvidence(f.evidence_url ?? "");
        if (isContributionLocked({ type: "fact", verification_status: f.verification_status, fact_checks: f.fact_checks, fact_votes: f.fact_votes })) {
          setLocked(true);
          setError(t("fact:error.locked"));
        }
      })
      .catch(() => setError(t("fact:error.genericWeb")))
      .finally(() => setLoading(false));
  }, [editId, t]);

  // Match mobile's guard: a missing/undefined score must read as low-rep, not
  // bypass the gate (mobile uses `(reputation_score ?? 0) < 100`). Skip the gate
  // when editing — the user already owns this fact.
  const lowReputation = !isEditing && (user?.reputation_score ?? 0) < 100;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (!category) { setError(t("fact:validation.selectCategory")); return; }
    if (statement.trim().length < 20) { setError(t("fact:validation.minLength")); return; }
    if (evidence.trim() && !/^https?:\/\//i.test(evidence.trim())) {
      setError(t("fact:validation.evidenceUrl")); return;
    }
    if (!isEditing && !truthGuarantee) { setError(t("fact:validation.guaranteeRequired")); return; }

    setSubmitting(true);
    try {
      if (isEditing && editId) {
        await DatabaseService.updateFact(editId, {
          statement: statement.trim(),
          category,
          evidenceUrl: evidence.trim(),
        });
        router.push("/aktivite");
      } else {
        await DatabaseService.submitFact({
          listingId: selectedListingId,
          statement: statement.trim(),
          category,
          truthGuarantee: true,
          evidenceUrl: evidence.trim(),
        });
        router.push(`/isletme/${id}`);
      }
    } catch (err: unknown) {
      if (isLockError(err)) {
        setLocked(true);
        setError(t("fact:error.locked"));
      } else {
        setError(err instanceof Error ? err.message : t("fact:error.genericWeb"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (!initialized || loading) return <LoadingSpinner message={t("common:status.loading")} />;
  if (!user) return null;

  return (
    <Container>
      <div className="max-w-2xl mx-auto py-8 md:py-10">
        <h1 className="font-serif text-2xl md:text-3xl font-semibold tracking-tight text-bilinc-text">
          {isEditing ? t("fact:editTitle") : t("fact:title")}
        </h1>
        {listing && (
          <p className="mt-1 text-sm text-bilinc-text-tertiary">{listing.name}</p>
        )}

        {lowReputation ? (
          <div className="mt-6 bg-bilinc-pending-soft border border-bilinc-pending rounded-2xl p-6">
            <div className="flex items-start gap-3">
              <svg aria-hidden="true" className="w-6 h-6 text-bilinc-pending flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
              <div>
                <h3 className="font-medium text-bilinc-text mb-1">{t("fact:lowReputation.title")}</h3>
                <p className="text-sm text-bilinc-text-secondary">
                  {t("fact:lowReputation.message")}
                </p>
                <p className="text-sm text-bilinc-text-tertiary mt-2">
                  {t("fact:lowReputation.currentScore", { score: user.reputation_score })}
                </p>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 bg-bilinc-surface border border-bilinc-border rounded-2xl p-6 md:p-8 space-y-6">
            {/* Tier picker — only when ancestors exist */}
            {!isEditing && tierOptions.length > 1 && (
              <div data-testid="tier-picker">
                <p className="block text-sm font-medium text-bilinc-text mb-2">
                  {t("fact:tier.label")}
                </p>
                <div className="space-y-2">
                  {tierOptions.map((opt, i) => {
                    const optTier =
                      i === 0
                        ? tierOf({ orgKind: opt.orgKind, entityType: opt.entityType })
                        : tierOf({ orgKind: opt.orgKind });
                    return (
                      <label
                        key={opt.listingId}
                        className="flex items-center gap-2 cursor-pointer"
                      >
                        <input
                          type="radio"
                          name="tier-picker"
                          data-testid={`tier-option-${opt.listingId}`}
                          checked={selectedListingId === opt.listingId}
                          onChange={() => setSelectedListingId(opt.listingId)}
                          className="w-4 h-4 text-bilinc-primary"
                        />
                        <TierChip tier={optTier} name={opt.name} />
                        {i === 0 && (
                          <span className="text-xs text-bilinc-text-tertiary">
                            ({t("common:ownership.thisPage")})
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
            {/* Category */}
            <div>
              <label htmlFor="fact-category" className="block text-sm font-medium text-bilinc-text mb-2">{t("fact:category.labelRequired")}</label>
              <select
                id="fact-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-bilinc-border bg-bilinc-input px-4 py-3 text-bilinc-text placeholder:text-bilinc-text-tertiary focus:outline-none focus:ring-2 focus:ring-bilinc-primary/30"
              >
                <option value="">{t("fact:category.placeholder")}</option>
                {FACT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{t("common:factCategory." + cat, { defaultValue: cat })}</option>
                ))}
              </select>
            </div>

            {/* Statement */}
            <div>
              <label htmlFor="fact-statement" className="block text-sm font-medium text-bilinc-text mb-2">{t("fact:statement.labelWeb")} *</label>
              <textarea
                id="fact-statement"
                value={statement}
                onChange={(e) => setStatement(e.target.value)}
                rows={4}
                className="w-full rounded-xl border border-bilinc-border bg-bilinc-input px-4 py-3 text-bilinc-text placeholder:text-bilinc-text-tertiary focus:outline-none focus:ring-2 focus:ring-bilinc-primary/30 resize-none"
                placeholder={t("fact:statement.placeholderWeb")}
              />
              <p className="text-xs text-bilinc-text-tertiary mt-1">{t("fact:statement.charCount", { count: statement.length })}</p>
            </div>

            {/* Evidence URL (optional) */}
            <div>
              <label htmlFor="fact-evidence" className="block text-sm font-medium text-bilinc-text mb-2">{t("fact:evidence.label")}</label>
              <input
                id="fact-evidence"
                type="url"
                inputMode="url"
                value={evidence}
                onChange={(e) => setEvidence(e.target.value)}
                className="w-full rounded-xl border border-bilinc-border bg-bilinc-input px-4 py-3 text-bilinc-text placeholder:text-bilinc-text-tertiary focus:outline-none focus:ring-2 focus:ring-bilinc-primary/30"
                placeholder={t("fact:evidence.placeholder")}
              />
              <p className="text-xs text-bilinc-text-tertiary mt-1">{t("fact:evidence.note")}</p>
            </div>

            {/* Truth Guarantee (create only) */}
            {!isEditing && (
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={truthGuarantee}
                  onChange={(e) => setTruthGuarantee(e.target.checked)}
                  className="mt-1 w-4 h-4 rounded border-bilinc-border text-bilinc-primary focus:ring-bilinc-primary/30"
                />
                <span className="text-sm text-bilinc-text">
                  {t("fact:truthGuarantee.labelWeb")}
                </span>
              </label>
            )}

            {error && <p role="alert" className="text-sm text-bilinc-disputed">{error}</p>}

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => router.back()}
                className={buttonClasses("outline", "md") + " flex-1"}
              >
                {t("common:actions.cancel")}
              </button>
              <button
                type="submit"
                disabled={submitting || locked}
                className={buttonClasses("amber", "lg") + " flex-1"}
              >
                {submitting && <Spinner />}
                {isEditing
                  ? (submitting ? t("fact:update.submitting") : t("fact:update.submit"))
                  : (submitting ? t("fact:submitting") : t("fact:submitWeb"))}
              </button>
            </div>
          </form>
        )}
      </div>
    </Container>
  );
}

export default function ReportFactPage() {
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <ReportFactForm />
    </Suspense>
  );
}
