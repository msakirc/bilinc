"use client";

import { useState, useEffect, useRef, useId } from "react";
import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/ui/Spinner";
import { useSuggestions } from "@/hooks/useSuggestions";

interface SearchBarProps {
  placeholder?: string;
  defaultValue?: string;
  onSearch: (query: string) => void;
  /** Called with the listing id when a suggestion is picked. */
  onSuggestionClick?: (id: string) => void;
  debounceMs?: number;
  size?: "md" | "lg";
  /** Reflects an in-flight search on the submit button (spinner + disabled). */
  loading?: boolean;
}

// Live search-as-you-type field for the /ara page (which owns the results
// region): the debounced onSearch keeps results + the ?q= URL in sync while
// typing. Autocomplete + combobox keyboard navigation (Up/Down/Enter/Escape)
// mirror SiteSearch; the suggestion fetch itself is the shared useSuggestions
// hook. (Navigate-on-submit search lives in SiteSearch instead.)
export function SearchBar({ placeholder, defaultValue = "", onSearch, onSuggestionClick, debounceMs = 300, size = "md", loading = false }: SearchBarProps) {
  const { t } = useTranslation("common");
  const resolvedPlaceholder = placeholder ?? `${t("actions.search")}...`;
  const [query, setQuery] = useState(defaultValue);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [active, setActive] = useState(-1);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const uid = useId();
  const listId = `search-list-${uid}`;

  const { items, loading: suggestLoading, reset: resetSuggest } = useSuggestions(query, { limit: 8, debounceMs });

  // Debounced live search — keeps results + the ?q= URL in sync while typing.
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => onSearch(query), debounceMs);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [query, debounceMs, onSearch]);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) setShowSuggestions(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  // A fresh suggestion set invalidates the highlighted index. Reset in render
  // (React's "adjust state when a prop changes" pattern) rather than in an effect.
  const [prevItems, setPrevItems] = useState(items);
  if (items !== prevItems) { setPrevItems(items); setActive(-1); }

  // Explicit submit (Enter with no active option, or the Search button) — fire
  // now, skip the debounce wait.
  function submit() {
    if (loading) return; // parity with the disabled button: no double-fire mid-search
    if (timerRef.current) clearTimeout(timerRef.current);
    resetSuggest();
    onSearch(query);
    setShowSuggestions(false);
    inputRef.current?.blur();
  }

  function clear() {
    setQuery("");
    setShowSuggestions(false);
    resetSuggest();
    inputRef.current?.focus();
  }

  function pickSuggestion(id: string) {
    onSuggestionClick?.(id);
    setShowSuggestions(false);
    resetSuggest();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") { setShowSuggestions(false); return; }
    if (!showSuggestions || items.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if (e.key === "Enter" && active >= 0 && active < items.length) {
      e.preventDefault();
      pickSuggestion(items[active].id);
    }
  }

  const sizeClasses = size === "lg" ? "px-5 py-4 text-lg" : "px-4 py-2.5 text-sm";
  const btnSize = size === "lg" ? "px-6 py-4 text-base" : "px-4 py-2.5 text-sm";

  const showList = showSuggestions && items.length > 0;
  const showLoading = showSuggestions && suggestLoading && items.length === 0 && query.trim().length >= 2;

  return (
    <div ref={wrapperRef} className="relative w-full">
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} role="search" className="flex items-stretch gap-2">
        <div className="relative flex-1">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-bilinc-text-tertiary pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            value={query}
            role="combobox"
            aria-expanded={showList}
            aria-controls={showList ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? `${listId}-opt-${active}` : undefined}
            onChange={(e) => { setQuery(e.target.value); setShowSuggestions(true); }}
            onFocus={() => setShowSuggestions(true)}
            onKeyDown={onKeyDown}
            placeholder={resolvedPlaceholder}
            aria-label={resolvedPlaceholder}
            className={`w-full ${sizeClasses} pl-10 ${query ? "pr-10" : ""} bg-bilinc-input text-bilinc-text placeholder:text-bilinc-text-tertiary rounded-xl border border-bilinc-border focus:outline-none focus:ring-2 focus:ring-bilinc-primary/30 focus:border-bilinc-primary transition`}
          />
          {query && (
            <button
              type="button"
              onClick={clear}
              aria-label={t("actions.clear")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-bilinc-text-tertiary hover:text-bilinc-text hover:bg-bilinc-surface-secondary transition"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
          {showList ? (
            <ul id={listId} role="listbox" aria-label={resolvedPlaceholder} className="absolute z-50 w-full mt-1 bg-bilinc-surface border border-bilinc-border rounded-xl shadow-lg overflow-hidden py-1">
              {items.map((s, i) => (
                <li key={s.id} id={`${listId}-opt-${i}`} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pickSuggestion(s.id)}
                    className={`w-full px-4 py-3 text-left flex flex-col transition ${i === active ? "bg-bilinc-surface-secondary" : "hover:bg-bilinc-surface-secondary"}`}
                  >
                    <span className="text-sm font-medium text-bilinc-text truncate">{s.name}</span>
                    {s.subtitle && <span className="text-xs text-bilinc-text-tertiary truncate">{s.subtitle}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : showLoading ? (
            <div role="status" aria-live="polite" className="absolute z-50 w-full mt-1 flex items-center gap-2 bg-bilinc-surface border border-bilinc-border rounded-xl shadow-lg overflow-hidden px-4 py-3 text-sm text-bilinc-text-tertiary">
              <Spinner className="w-4 h-4" />
              {t("search:status.searching")}
            </div>
          ) : null}
        </div>
        <button
          type="submit"
          disabled={loading}
          aria-busy={loading}
          aria-label={t("actions.search")}
          className={`shrink-0 ${btnSize} flex items-center justify-center gap-2 rounded-xl bg-bilinc-primary font-semibold text-white transition hover:opacity-90 active:scale-[0.97] disabled:opacity-60 disabled:active:scale-100 focus:outline-none focus:ring-2 focus:ring-bilinc-primary/40`}
        >
          {loading && (
            <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
            </svg>
          )}
          <span>{t("actions.search")}</span>
        </button>
      </form>
    </div>
  );
}
