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

type FilterTab = "pending" | "approved" | "rejected" | "all";
const filterTabKeys: FilterTab[] = ["pending", "approved", "rejected", "all"];

interface AdminSuggestion {
  id: string;
  name: string;
  entity_type: "business" | "product" | "brand";
  city_code: string | null;
  category_hint: string | null;
  note: string | null;
  status: string;
  created_at: string;
  suggester?: { username: string } | null;
  city?: { name: string } | null;
}

export default function AdminSuggestionsPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormat();
  const toast = useToast();
  const [items, setItems] = useState<AdminSuggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [filter, setFilter] = useState<FilterTab>("pending");

  const fetchItems = useCallback(async () => {
    setLoading(true);
    try {
      const status = filter === "all" ? undefined : filter;
      const data = await DatabaseService.getListingSuggestions(PAGE_SIZE, page * PAGE_SIZE, status) as unknown as AdminSuggestion[];
      setItems(data);
      setHasMore(data.length === PAGE_SIZE);
    } catch (err) {
      console.error("Failed to fetch suggestions:", err);
    } finally {
      setLoading(false);
    }
  }, [page, filter]);

  useEffect(() => { fetchItems(); }, [fetchItems]);

  // Atomic decision: 'approve' creates the real listing + links it back; 'reject'
  // marks the suggestion rejected. Both run is_admin-guarded server-side.
  const decide = async (item: AdminSuggestion, action: "approve" | "reject") => {
    // Reject is irreversible from the queue (the row drops out), so confirm it.
    if (action === "reject" && !window.confirm(t("suggest:admin.confirmReject"))) return;
    try {
      await DatabaseService.decideSuggestion(item.id, action);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      // Nudge the sidebar pending badge to refresh without a full reload.
      window.dispatchEvent(new Event("bilinc:admin-counts-changed"));
      toast.success(t("admin:toast.saved"));
    } catch (err) {
      console.error("Failed to decide suggestion:", err);
      toast.error(action === "approve" ? t("suggest:admin.approveError") : t("suggest:admin.rejectError"));
    }
  };

  const handleTabChange = (key: FilterTab) => {
    setFilter(key);
    setPage(0);
  };

  const filterTabs = filterTabKeys.map((key) => ({
    key,
    label: t("suggest:admin.tabs." + key, { defaultValue: key }),
  }));

  return (
    <div>
      <PageHeader title={t("suggest:admin.title")} subtitle={t("suggest:admin.subtitle")} />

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
            testid="admin-suggestions-table"
            headers={[
              t("suggest:admin.col.name"),
              t("suggest:admin.col.type"),
              t("suggest:admin.col.city"),
              t("suggest:admin.col.category"),
              t("suggest:admin.col.note"),
              t("suggest:admin.col.by"),
              t("suggest:admin.col.when"),
              "",
            ]}
          >
            {items.map((item) => (
              <tr key={item.id} data-testid={`admin-suggestion-row-${item.id}`} className="hover:bg-bilinc-surface-secondary/50 transition">
                <td className="px-4 py-3 font-medium text-bilinc-text max-w-[220px]">{item.name}</td>
                <td className="px-4 py-3">
                  <Badge variant="default">{t("suggest:type." + item.entity_type, { defaultValue: item.entity_type })}</Badge>
                </td>
                <td className="px-4 py-3 text-bilinc-text-secondary">{item.city?.name || "-"}</td>
                <td className="px-4 py-3 text-bilinc-text-secondary max-w-[160px] truncate">{item.category_hint || "-"}</td>
                <td className="px-4 py-3 text-bilinc-text-secondary max-w-[220px] truncate">{item.note || "-"}</td>
                <td className="px-4 py-3 text-bilinc-text-secondary">{item.suggester?.username || "-"}</td>
                <td className="px-4 py-3 text-bilinc-text-secondary text-xs">{formatDate(item.created_at)}</td>
                <td className="px-4 py-3">
                  {item.status === "pending" ? (
                    <div className="flex gap-2">
                      <button
                        data-testid={`admin-suggestion-approve-${item.id}`}
                        onClick={() => decide(item, "approve")}
                        className={buttonClasses("primary", "sm")}
                      >
                        {t("suggest:admin.approve")}
                      </button>
                      <button
                        data-testid={`admin-suggestion-reject-${item.id}`}
                        onClick={() => decide(item, "reject")}
                        className={buttonClasses("outline", "sm")}
                      >
                        {t("suggest:admin.reject")}
                      </button>
                    </div>
                  ) : (
                    <Badge variant={item.status === "approved" ? "verified" : "default"}>
                      {t("suggest:admin.status." + item.status, { defaultValue: item.status })}
                    </Badge>
                  )}
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={8} data-testid="admin-suggestions-empty">
                  <EmptyState icon="list" title={t("suggest:admin.empty")} />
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
