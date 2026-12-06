"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DatabaseService, type AdminOwnershipOverride } from "@/lib/database";
import { useFormat } from "@/i18n/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { useToast } from "@/components/ui/Toast";

const PAGE_SIZE = 50;

// ─── Types ───────────────────────────────────────────────────────────────────

interface CatalogNameEntry {
  id: string;
  name: string;
  entityType?: string;
}

interface PickedEntity {
  cid: string;
  name: string;
  entityType?: string;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function fetchCatalogNames(ids: string[]): Promise<CatalogNameEntry[]> {
  if (ids.length === 0) return [];
  const deduped = [...new Set(ids)].filter(Boolean);
  if (deduped.length === 0) return [];
  const res = await fetch(`/api/catalog/batch?ids=${deduped.join(",")}`);
  if (!res.ok) return [];
  return res.json() as Promise<CatalogNameEntry[]>;
}

async function searchCatalog(query: string): Promise<CatalogNameEntry[]> {
  if (!query.trim()) return [];
  const res = await fetch("/api/catalog/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: query.trim(), limit: 10 }),
  });
  if (!res.ok) return [];
  // search route returns SearchResult[] (snake_case: id, name, entity_type, city_code...)
  const rows = (await res.json()) as Array<{ id: string; name: string; entity_type?: string }>;
  return rows.map((r) => ({ id: r.id, name: r.name, entityType: r.entity_type }));
}

// ─── EntitySearch — typeahead picker ─────────────────────────────────────────

interface EntitySearchProps {
  testid: string;
  placeholder: string;
  picked: PickedEntity | null;
  onPick: (entity: PickedEntity) => void;
  onClear: () => void;
}

function EntitySearch({ testid, placeholder, picked, onPick, onClear }: EntitySearchProps) {
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<CatalogNameEntry[]>([]);
  const [open, setOpen] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Fix 1: track the latest query so a stale in-flight response is discarded
  const latestQueryRef = useRef<string>("");

  // Debounced search
  const handleChange = (value: string) => {
    setQuery(value);
    latestQueryRef.current = value;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!value.trim()) {
      setCandidates([]);
      setOpen(false);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      const capturedQuery = value;
      const results = await searchCatalog(capturedQuery);
      // Only apply results if this query is still the latest
      if (latestQueryRef.current !== capturedQuery) return;
      setCandidates(results);
      setOpen(results.length > 0);
    }, 300);
  };

  // Close dropdown on outside click; Fix 2: also clear the debounce timer on unmount
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => {
      document.removeEventListener("mousedown", handler);
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  if (picked) {
    return (
      <div className="flex items-center gap-1 rounded border bg-bilinc-surface px-2 py-1">
        <span className="text-sm text-bilinc-text font-medium" data-testid={`${testid}-picked`}>
          {picked.name}
        </span>
        {picked.entityType && (
          <Badge variant="default" size="sm">{picked.entityType}</Badge>
        )}
        <button
          data-testid={`${testid}-clear`}
          onClick={onClear}
          className="ml-1 text-bilinc-text-secondary hover:text-bilinc-text text-xs"
          aria-label="Clear"
        >
          ✕
        </button>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <input
        data-testid={testid}
        value={query}
        onChange={(e) => handleChange(e.target.value)}
        placeholder={placeholder}
        className="rounded border px-2 py-1 text-sm w-56"
        autoComplete="off"
      />
      {open && candidates.length > 0 && (
        <ul className="absolute z-50 mt-1 w-72 rounded border bg-bilinc-surface shadow-md max-h-60 overflow-y-auto">
          {candidates.map((c) => (
            <li key={c.id}>
              <button
                data-testid={`${testid}-option-${c.id}`}
                className="w-full text-left px-3 py-2 text-sm hover:bg-bilinc-surface-secondary flex items-center gap-2"
                onMouseDown={(e) => {
                  // mousedown fires before blur; prevent input from losing focus first
                  e.preventDefault();
                  onPick({ cid: c.id, name: c.name, entityType: c.entityType });
                  setQuery("");
                  setCandidates([]);
                  setOpen(false);
                }}
              >
                <span className="flex-1 truncate">{c.name}</span>
                {c.entityType && (
                  <Badge variant="default" size="sm">{c.entityType}</Badge>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─── Main page ───────────────────────────────────────────────────────────────

export default function AdminOwnershipPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormat();
  const toast = useToast();

  // Table state
  const [items, setItems] = useState<AdminOwnershipOverride[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  // Resolved names for table rows: cid → name
  const [resolvedNames, setResolvedNames] = useState<Record<string, string>>({});
  // Resolved usernames for audit columns: userId → username
  const [resolvedUsers, setResolvedUsers] = useState<Record<string, string>>({});

  // Form state
  const [pickedChild, setPickedChild] = useState<PickedEntity | null>(null);
  const [pickedParent, setPickedParent] = useState<PickedEntity | null>(null);
  const [edgeKind, setEdgeKind] = useState("parent_org");
  const [submitting, setSubmitting] = useState(false);

  // ── Fetch page ──────────────────────────────────────────────────────────────
  const fetchItems = useCallback(async (pageIndex: number) => {
    const data = await DatabaseService.getOwnershipOverrides(PAGE_SIZE, pageIndex * PAGE_SIZE);
    setItems(data);
    setHasMore(data.length === PAGE_SIZE);

    // Resolve catalog names for visible cids — replace (not accumulate) so the
    // map is always scoped to the current page's rows and never goes stale on
    // page turns or mid-session catalog changes.
    const cids = [...new Set(data.flatMap((r) => [r.child_cid, r.parent_cid]))];
    if (cids.length > 0) {
      const entries = await fetchCatalogNames(cids);
      const nameMap: Record<string, string> = {};
      for (const e of entries) nameMap[e.id] = e.name;
      setResolvedNames(nameMap);
    } else {
      setResolvedNames({});
    }

    // Resolve usernames for created_by / updated_by — same replace strategy.
    const userIds = [
      ...new Set(
        data.flatMap((r) => [r.created_by, r.updated_by]).filter((id): id is string => !!id),
      ),
    ];
    if (userIds.length > 0) {
      const users = await DatabaseService.getUsersByIds(userIds);
      const userMap: Record<string, string> = {};
      for (const u of users) userMap[u.id] = u.username;
      setResolvedUsers(userMap);
    } else {
      setResolvedUsers({});
    }
  }, []);

  useEffect(() => { void fetchItems(page); }, [fetchItems, page]);

  // ── Add ──────────────────────────────────────────────────────────────────────
  const add = async () => {
    if (!pickedChild || !pickedParent || submitting) return;
    setSubmitting(true);
    try {
      await DatabaseService.upsertOwnershipOverride({
        childCid: pickedChild.cid,
        parentCid: pickedParent.cid,
        edgeKind,
      });
      window.dispatchEvent(new Event("bilinc:admin-counts-changed"));
      toast.success(t("admin:toast.saved"));
      setPickedChild(null);
      setPickedParent(null);
      await fetchItems(page);
    } catch {
      toast.error(t("admin:ownership.addError"));
    } finally {
      setSubmitting(false);
    }
  };

  // ── Remove ───────────────────────────────────────────────────────────────────
  const remove = async (item: AdminOwnershipOverride) => {
    if (!window.confirm(t("admin:ownership.confirmRemove"))) return;
    try {
      await DatabaseService.deactivateOwnershipOverride(item.id);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
    } catch {
      toast.error(t("admin:ownership.removeError"));
    }
  };

  // ── Helpers ──────────────────────────────────────────────────────────────────
  const resolveCid = (cid: string) =>
    resolvedNames[cid] ?? `${cid.slice(0, 8)}…`;

  const resolveUser = (uid: string | null) =>
    uid ? (resolvedUsers[uid] ?? `${uid.slice(0, 8)}…`) : "—";

  return (
    <div>
      <PageHeader title={t("admin:ownership.title")} subtitle={t("admin:ownership.subtitle")} />

      {/* ── Add form ── */}
      <div className="mb-6 flex flex-wrap items-end gap-2">
        <EntitySearch
          testid="admin-override-child"
          placeholder={t("admin:ownership.childSearchPlaceholder")}
          picked={pickedChild}
          onPick={setPickedChild}
          onClear={() => setPickedChild(null)}
        />
        <EntitySearch
          testid="admin-override-parent"
          placeholder={t("admin:ownership.parentSearchPlaceholder")}
          picked={pickedParent}
          onPick={setPickedParent}
          onClear={() => setPickedParent(null)}
        />
        <select
          data-testid="admin-override-edgekind"
          value={edgeKind}
          onChange={(e) => setEdgeKind(e.target.value)}
          className="rounded border px-2 py-1"
        >
          <option value="parent_org">{t("admin:ownership.parentOrg")}</option>
          <option value="owned_by">{t("admin:ownership.ownedBy")}</option>
        </select>
        <button
          data-testid="admin-override-submit"
          onClick={add}
          disabled={submitting || !pickedChild || !pickedParent}
          className={buttonClasses("primary", "sm")}
        >
          {t("admin:ownership.add")}
        </button>
      </div>

      {/* ── Table ── */}
      {items.length === 0 ? (
        <div data-testid="admin-overrides-empty">
          <EmptyState title={t("admin:ownership.empty")} />
        </div>
      ) : (
        <>
          <DataTable
            headers={[
              t("admin:ownership.childCol"),
              t("admin:ownership.parentCol"),
              t("admin:ownership.edgeKindCol"),
              t("admin:ownership.createdByCol"),
              t("admin:ownership.updatedByCol"),
              t("admin:ownership.createdAtCol"),
              "",
            ]}
          >
            {items.map((it) => (
              <tr key={it.id} data-testid={`admin-override-row-${it.id}`}>
                <td className="px-4 py-3 text-sm text-bilinc-text" title={it.child_cid}>
                  {resolveCid(it.child_cid)}
                </td>
                <td className="px-4 py-3 text-sm text-bilinc-text" title={it.parent_cid}>
                  {resolveCid(it.parent_cid)}
                </td>
                <td className="px-4 py-3">
                  <Badge variant="default" size="sm">
                    {t(it.edge_kind === "owned_by" ? "admin:ownership.ownedBy" : "admin:ownership.parentOrg")}
                  </Badge>
                </td>
                <td className="px-4 py-3 text-sm text-bilinc-text-secondary">
                  {resolveUser(it.created_by)}
                </td>
                <td className="px-4 py-3 text-sm text-bilinc-text-secondary">
                  {resolveUser(it.updated_by)}
                </td>
                <td className="px-4 py-3 text-xs text-bilinc-text-secondary">
                  {formatDate(it.created_at)}
                </td>
                <td className="px-4 py-3">
                  <button
                    data-testid={`admin-override-remove-${it.id}`}
                    onClick={() => remove(it)}
                    className={buttonClasses("outline", "sm")}
                  >
                    {t("admin:ownership.remove")}
                  </button>
                </td>
              </tr>
            ))}
          </DataTable>

          {/* ── Pagination ── */}
          <div className="flex items-center justify-between mt-4">
            <p className="text-sm text-bilinc-text-secondary">
              {t("admin:pagination.page", { page: page + 1 })}
            </p>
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
