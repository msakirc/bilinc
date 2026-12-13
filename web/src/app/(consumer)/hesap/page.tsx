"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { DatabaseService } from "@/lib/database";
import { useAuthStore } from "@/store/auth";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { Spinner } from "@/components/ui/Spinner";

// Self-service account settings — currently just the KVKK/Apple-5.1.1(v) account
// deletion path (web parity with mobile settings/account). Auth-gated like /aktivite.
export default function AccountPage() {
  const router = useRouter();
  const { t } = useTranslation();
  const { user, initialized, initialize, signOut } = useAuthStore();

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    initialize();
  }, [initialize]);

  useEffect(() => {
    // Don't bounce to /giris during deletion: signOut() nulls the user, and the
    // deletion handler redirects to "/" itself — this guard avoids racing it.
    if (initialized && !user && !deleting) router.replace("/giris");
  }, [initialized, user, router, deleting]);

  async function handleDelete() {
    if (deleting) return;
    setDeleting(true);
    setError("");
    try {
      // KVKK erasure: purge Storage media first (the RPC can't touch storage.objects).
      // Best-effort — never block deletion on it.
      await DatabaseService.purgeMyStorage().catch(() => {});
      await DatabaseService.deleteAccount();
      try {
        await signOut();
      } catch {
        // session already invalid server-side; local sign-out is what matters
      }
      router.replace("/");
    } catch {
      setError(t("settings:account.danger.deleteErrorMessage"));
      setDeleting(false);
    }
  }

  if (!initialized) return <LoadingSpinner message={t("common:status.loading")} />;
  if (!user) return null;

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-bilinc-text mb-6">{t("settings:account.title")}</h1>

      <section className="rounded-2xl border border-bilinc-disputed/40 bg-bilinc-surface p-6">
        <h2 className="text-lg font-bold text-bilinc-disputed">{t("settings:account.danger.title")}</h2>
        <p className="mt-2 text-sm text-bilinc-text-secondary">{t("settings:account.danger.description")}</p>

        {error && <p className="mt-3 text-sm text-bilinc-disputed" role="alert">{error}</p>}

        {!confirming ? (
          <button
            type="button"
            data-testid="delete-account-open"
            onClick={() => setConfirming(true)}
            className="mt-4 rounded-lg bg-bilinc-disputed px-4 py-2 text-sm font-semibold text-white"
          >
            {t("settings:account.danger.deleteButton")}
          </button>
        ) : (
          <div className="mt-4">
            <p className="mb-3 text-sm font-medium text-bilinc-text">{t("settings:account.danger.confirmMessage")}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="delete-account-confirm"
                disabled={deleting}
                onClick={handleDelete}
                className="inline-flex items-center gap-2 rounded-lg bg-bilinc-disputed px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {deleting && <Spinner className="w-4 h-4" />}
                {deleting ? t("settings:account.danger.deleting") : t("settings:account.danger.confirmYes")}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirming(false)}
                className="rounded-lg border border-bilinc-border px-4 py-2 text-sm text-bilinc-text-secondary hover:text-bilinc-text disabled:opacity-60"
              >
                {t("common:actions.cancel")}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
