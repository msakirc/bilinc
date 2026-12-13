"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { DatabaseService } from "@/lib/database";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { useAuthStore } from "@/store/auth";

interface BlockedUser {
  id: string;
  username: string;
  display_name: string | null;
}

// Self-service "manage blocked users" — the web counterpart of the block action
// in ReportButton. Lets a user see who they've blocked and unblock them, which
// the DB layer (unblockUser) already supports. Auth-gated like /aktivite.
export default function BlockedUsersPage() {
  const router = useRouter();
  const { t } = useTranslation();
  const { user, initialized, initialize } = useAuthStore();

  const [blocked, setBlocked] = useState<BlockedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  useEffect(() => {
    initialize();
  }, [initialize]);

  useEffect(() => {
    if (initialized && !user) {
      router.replace("/giris");
    }
  }, [initialized, user, router]);

  useEffect(() => {
    // Guests get redirected by the effect above; clear loading so we render the
    // (empty) not-signed-in state instead of an indefinite spinner if that no-ops.
    if (!user) { setLoading(false); return; }
    async function load() {
      try {
        setError(false);
        setBlocked(await DatabaseService.getBlockedUsers());
      } catch {
        // Distinguish a failed load from a genuinely empty list — otherwise a
        // transient outage reads as "you haven't blocked anyone".
        setError(true);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [user]);

  async function handleUnblock(id: string) {
    if (removingId) return;
    setRemovingId(id);
    try {
      await DatabaseService.unblockUser(id);
      setBlocked((prev) => prev.filter((b) => b.id !== id));
    } catch {
      alert(t("common:moderation.unblockError"));
    } finally {
      setRemovingId(null);
    }
  }

  if (!initialized || loading) return <LoadingSpinner message={t("common:status.loading")} />;
  if (!user) return null;

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-bilinc-text mb-1">{t("common:moderation.manageTitle")}</h1>
      <p className="text-sm text-bilinc-text-secondary mb-6">{t("common:moderation.manageSubtitle")}</p>

      {error ? (
        <EmptyState title={t("chrome:error.title")} subtitle={t("chrome:error.subtitle")} icon="info" />
      ) : blocked.length > 0 ? (
        <ul className="space-y-2" data-testid="blocked-users-list">
          {blocked.map((b) => (
            <li
              key={b.id}
              data-testid={`blocked-user-${b.id}`}
              className="flex items-center justify-between gap-3 bg-bilinc-surface border border-bilinc-border rounded-xl px-4 py-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 shrink-0 rounded-full bg-bilinc-primary flex items-center justify-center text-white text-sm font-bold">
                  {(b.username || "?")[0].toUpperCase()}
                </span>
                <span className="truncate font-medium text-bilinc-text">
                  {b.display_name || b.username || t("common:moderation.unknownUser")}
                </span>
              </div>
              <button
                data-testid={`unblock-${b.id}`}
                onClick={() => handleUnblock(b.id)}
                disabled={removingId === b.id}
                className="shrink-0 inline-flex items-center gap-2 rounded-lg border border-bilinc-border px-3 py-1.5 text-sm font-medium text-bilinc-text-secondary hover:text-bilinc-text hover:bg-bilinc-surface-secondary transition disabled:opacity-60"
              >
                {removingId === b.id && <Spinner className="w-4 h-4" />}
                {t("common:moderation.unblock")}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t("common:moderation.manageEmpty")} icon="info" />
      )}
    </div>
  );
}
