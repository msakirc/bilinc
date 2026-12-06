"use client";

import { useEffect, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { DatabaseService } from "@/lib/database";
import type { ModerationLogEntry } from "@/lib/types";
import { useFormat } from "@/i18n/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable } from "@/components/ui/DataTable";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { buttonClasses } from "@/components/ui/buttonVariants";

const PAGE_SIZE = 50;

const KNOWN_ENTITIES = ["review", "fact", "listing", "user"];

export default function AdminAuditLogPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormat();
  const [entries, setEntries] = useState<ModerationLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);

  const entityLabel = (e: string) =>
    KNOWN_ENTITIES.includes(e) ? t("admin:audit.entity." + e) : e;

  const fetchEntries = useCallback(async () => {
    setLoading(true);
    try {
      const data = await DatabaseService.getModerationLog(PAGE_SIZE, page * PAGE_SIZE);
      setEntries(data as ModerationLogEntry[]);
      setHasMore(data.length === PAGE_SIZE);
    } catch (err) {
      console.error("Failed to fetch moderation log:", err);
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { fetchEntries(); }, [fetchEntries]);

  return (
    <div>
      <PageHeader title={t("admin:audit.title")} subtitle={t("admin:audit.subtitle")} />

      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-8 h-8 border-2 border-bilinc-primary border-t-transparent rounded-full animate-spin" />
        </div>
      ) : (
        <>
          <DataTable
            testid="admin-audit-table"
            headers={[
              t("admin:audit.columns.date"),
              t("admin:audit.columns.actor"),
              t("admin:audit.columns.entity"),
              t("admin:audit.columns.field"),
              t("admin:audit.columns.change"),
            ]}
          >
            {entries.map((entry) => (
              <tr key={entry.id} data-testid={`admin-audit-row-${entry.id}`} className="hover:bg-bilinc-surface-secondary/50 transition">
                <td className="px-4 py-3 text-bilinc-text-secondary text-xs whitespace-nowrap">{formatDate(entry.created_at)}</td>
                <td className="px-4 py-3 text-bilinc-text-secondary">{entry.actor?.username || "-"}</td>
                <td className="px-4 py-3">
                  <Badge variant="default">{entityLabel(entry.entity_type)}</Badge>
                </td>
                <td className="px-4 py-3 text-bilinc-text-secondary">{entry.field}</td>
                <td className="px-4 py-3 text-bilinc-text-secondary max-w-[260px] truncate">
                  <span className="line-through text-bilinc-disputed/70">{entry.old_value || "-"}</span>
                  <span className="mx-2">→</span>
                  <span className="text-bilinc-verified">{entry.new_value || "-"}</span>
                </td>
              </tr>
            ))}
            {entries.length === 0 && (
              <tr>
                <td colSpan={5} data-testid="admin-audit-empty">
                  <EmptyState icon="list" title={t("admin:audit.empty")} />
                </td>
              </tr>
            )}
          </DataTable>

          <div className="flex items-center justify-between mt-4">
            <p className="text-sm text-bilinc-text-secondary">{t("admin:pagination.page", { page: page + 1 })}</p>
            <div className="flex gap-2">
              <button
                data-testid="admin-page-prev"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
                className={buttonClasses("outline", "sm")}
              >
                {t("admin:pagination.previous")}
              </button>
              <button
                data-testid="admin-page-next"
                onClick={() => setPage((p) => p + 1)}
                disabled={!hasMore}
                className={buttonClasses("outline", "sm")}
              >
                {t("admin:pagination.next")}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
