"use client";

import { useEffect, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { DatabaseService } from "@/lib/database";
import { useFormat } from "@/i18n/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { FilterTabs } from "@/components/ui/FilterTabs";
import { DataTable } from "@/components/ui/DataTable";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { useToast } from "@/components/ui/Toast";

const PAGE_SIZE = 50;

type FilterTab = "pending" | "actioned" | "dismissed" | "all";

const filterTabKeys: FilterTab[] = ["pending", "actioned", "dismissed", "all"];

interface AdminReport {
  id: string;
  content_type: "review" | "fact";
  content_id: string;
  reason: string;
  note: string | null;
  status: string;
  created_at: string;
  reporter?: { username: string } | null;
  preview?: string | null;
}

export default function AdminReportsPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormat();
  const toast = useToast();
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [filter, setFilter] = useState<FilterTab>("pending");
  // Id of the report whose decision RPC is in flight — disables its row's buttons
  // to prevent a double-submit racing the optimistic list update.
  const [deciding, setDeciding] = useState<string | null>(null);

  const fetchReports = useCallback(async () => {
    setLoading(true);
    try {
      const status = filter === "all" ? undefined : filter;
      const data = await DatabaseService.getContentReports(PAGE_SIZE, page * PAGE_SIZE, status) as AdminReport[];
      setReports(data);
      setHasMore(data.length === PAGE_SIZE);
    } catch (err) {
      console.error("Failed to fetch reports:", err);
    } finally {
      setLoading(false);
    }
  }, [page, filter]);

  useEffect(() => { fetchReports(); }, [fetchReports]);

  // Atomic decision: 'hide' removes the review / retracts the fact AND marks the
  // report actioned in one transaction; 'dismiss' just resolves the report.
  const decide = async (report: AdminReport, action: "hide" | "dismiss") => {
    if (deciding) return; // ignore double-clicks while a decision is in flight
    setDeciding(report.id);
    try {
      await DatabaseService.decideReport(report.id, action);
      setReports((prev) =>
        action === "hide"
          // 'hide' resolves EVERY pending report for this content server-side, so
          // drop all sibling rows (same content), not just the clicked one —
          // otherwise a stale sibling lingers and a later dismiss on it no-ops.
          ? prev.filter((r) => !(r.content_type === report.content_type && r.content_id === report.content_id))
          : prev.filter((r) => r.id !== report.id),
      );
      toast.success(t("admin:toast.saved"));
    } catch (err) {
      console.error("Failed to decide report:", err);
      toast.error(t("admin:toast.error"));
    } finally {
      setDeciding(null);
    }
  };

  const handleTabChange = (key: FilterTab) => {
    setFilter(key);
    setPage(0);
  };

  const filterTabs = filterTabKeys.map((key) => ({
    key,
    label: t("admin:reports.tabs." + key),
  }));

  const contentHref = (r: AdminReport) =>
    r.content_type === "review" ? "/yonetim/yorumlar" : "/yonetim/bilgiler";

  return (
    <div>
      <PageHeader title={t("admin:reports.title")} subtitle={t("admin:reports.subtitle")} />

      <FilterTabs
        tabs={filterTabs}
        value={filter}
        onChange={handleTabChange}
        testid={(k) => `admin-filter-${k}`}
      />

      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-8 h-8 border-2 border-bilinc-primary border-t-transparent rounded-full animate-spin" />
        </div>
      ) : (
        <>
          <DataTable
            testid="admin-reports-table"
            headers={[
              t("admin:reports.columns.content"),
              t("admin:reports.columns.reason"),
              t("admin:reports.columns.reporter"),
              t("admin:reports.columns.note"),
              t("admin:reports.columns.date"),
              t("admin:reports.columns.actions"),
            ]}
          >
            {reports.map((report) => (
              <tr key={report.id} data-testid={`admin-report-row-${report.id}`} className="hover:bg-bilinc-surface-secondary/50 transition">
                <td className="px-4 py-3 max-w-[280px]">
                  <a href={contentHref(report)} className="text-bilinc-text font-medium hover:underline">
                    {t("admin:reports.contentType." + report.content_type)}
                  </a>
                  {report.preview ? (
                    <span className="block text-xs text-bilinc-text-secondary line-clamp-2">{report.preview}</span>
                  ) : (
                    <span className="block text-xs text-bilinc-text-tertiary italic">{t("admin:reports.deleted")}</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <Badge variant="default">{t("common:moderation.reasons." + report.reason, { defaultValue: report.reason })}</Badge>
                </td>
                <td className="px-4 py-3 text-bilinc-text-secondary">{report.reporter?.username || "-"}</td>
                <td className="px-4 py-3 text-bilinc-text-secondary max-w-[200px] truncate">{report.note || "-"}</td>
                <td className="px-4 py-3 text-bilinc-text-secondary text-xs">{formatDate(report.created_at)}</td>
                <td className="px-4 py-3">
                  {report.status === "pending" ? (
                    <div className="flex gap-2">
                      <button
                        data-testid={`admin-report-hide-${report.id}`}
                        onClick={() => decide(report, "hide")}
                        disabled={deciding === report.id}
                        className={buttonClasses("amber", "sm") + " disabled:opacity-50"}
                      >
                        {t("admin:reports.hide")}
                      </button>
                      <button
                        data-testid={`admin-report-dismiss-${report.id}`}
                        onClick={() => decide(report, "dismiss")}
                        disabled={deciding === report.id}
                        className={buttonClasses("outline", "sm") + " disabled:opacity-50"}
                      >
                        {t("admin:reports.dismiss")}
                      </button>
                    </div>
                  ) : (
                    <Badge variant={report.status === "actioned" ? "verified" : "default"}>
                      {t("admin:reports.status." + report.status)}
                    </Badge>
                  )}
                </td>
              </tr>
            ))}
            {reports.length === 0 && (
              <tr>
                <td colSpan={6} data-testid="admin-reports-empty">
                  <EmptyState icon="list" title={t("admin:reports.empty")} />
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
