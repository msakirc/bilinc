"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { DatabaseService } from "@/lib/database";

export interface Suggestion {
  id: string;
  name: string;
  subtitle?: string;
}

interface Options {
  limit?: number;
  debounceMs?: number;
}

// Debounced, race-guarded catalog autocomplete shared by the navbar/hero
// (SiteSearch) and the /ara SearchBar. The req-id guard drops out-of-order
// responses so a slow earlier fetch can't overwrite a newer one. Subtitle
// falls back to the localized entity type when the catalog has no category.
// `reset()` invalidates any in-flight fetch and clears items — call it on
// navigate/submit so a stale panel doesn't linger.
export function useSuggestions(query: string, { limit = 6, debounceMs = 250 }: Options = {}) {
  const { t } = useTranslation();
  const [items, setItems] = useState<Suggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const reqId = useRef(0);

  useEffect(() => {
    const q = query.trim();
    const id = ++reqId.current;
    const timer = setTimeout(async () => {
      if (q.length < 2) {
        if (reqId.current === id) { setItems([]); setLoading(false); }
        return;
      }
      if (reqId.current === id) setLoading(true);
      try {
        const rows = await DatabaseService.getSearchSuggestions(q, limit);
        if (reqId.current !== id) return;
        setItems(rows.map((s) => ({
          id: s.id,
          name: s.name,
          subtitle: s.category_name ?? t("common:entityType." + s.entity_type, { defaultValue: s.entity_type }),
        })));
      } catch {
        if (reqId.current === id) setItems([]);
      } finally {
        if (reqId.current === id) setLoading(false);
      }
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [query, limit, debounceMs, t]);

  const reset = useCallback(() => {
    reqId.current++; // drop any pending fetch
    setItems([]);
    setLoading(false);
  }, []);

  return { items, loading, reset };
}
