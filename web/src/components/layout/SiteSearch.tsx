"use client";

import { useState, useEffect, useRef, useCallback, useId } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/ui/Spinner";
import { useSuggestions } from "@/hooks/useSuggestions";

type SiteSearchVariant = "navbar" | "hero";

interface SiteSearchProps {
  autoFocus?: boolean;
  onNavigate?: () => void;
  /** `navbar` = compact rounded-full pill (default). `hero` = large boxed
   *  field with a labelled submit button, for the home hero. */
  variant?: SiteSearchVariant;
  /** Placeholder override (defaults to the navbar placeholder). */
  placeholder?: string;
  /** Submit-button text. When set (hero), the button shows this label instead
   *  of the bare search icon. */
  submitLabel?: string;
}

// Site-wide search with live autocomplete + combobox keyboard navigation
// (Up/Down/Enter/Escape). Navigate-on-submit: typing suggests, submitting goes
// to /ara, picking a suggestion goes to the listing. Used in the navbar (compact
// pill) and the home hero (large box). The /ara page uses SearchBar instead —
// it needs live search-as-you-type because it owns the results region.
export function SiteSearch({ autoFocus = false, onNavigate, variant = "navbar", placeholder, submitLabel }: SiteSearchProps) {
  const { t } = useTranslation("common");
  const router = useRouter();
  const uid = useId();
  const listId = `site-search-list-${uid}`;
  const hero = variant === "hero";

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);

  const { items, loading, reset: resetSuggest } = useSuggestions(query, { limit: 6 });

  // A fresh suggestion set invalidates the highlighted index. Reset in render
  // (React's "adjust state when a prop changes" pattern) rather than in an effect.
  const [prevItems, setPrevItems] = useState(items);
  if (items !== prevItems) { setPrevItems(items); setActive(-1); }

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  // The navbar persists across client navigations, so fully reset local state on
  // navigate — otherwise the input keeps stale text and a dangling
  // aria-activedescendant pointing at an unrendered option.
  const reset = useCallback(() => {
    resetSuggest(); // drop any pending suggestion fetch + clear items
    setOpen(false);
    setActive(-1);
    setQuery("");
  }, [resetSuggest]);

  const go = useCallback((href: string) => {
    reset();
    onNavigate?.();
    router.push(href);
  }, [reset, router, onNavigate]);

  function submit() {
    const q = query.trim();
    reset();
    onNavigate?.();
    router.push(q ? `/ara?q=${encodeURIComponent(q)}` : "/ara");
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") { setOpen(false); return; }
    if (!open || items.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if (e.key === "Enter" && active >= 0 && active < items.length) {
      e.preventDefault();
      go(`/isletme/${items[active].id}`);
    }
  }

  const qlen = query.trim().length;
  const showList = open && items.length > 0;
  // Feedback row while a fetch is in flight and nothing has come back yet.
  const showLoading = open && qlen >= 2 && loading && items.length === 0;

  const formClass = hero
    ? "flex items-center gap-2 bg-bilinc-surface border border-bilinc-border rounded-2xl pl-5 pr-2 py-2 shadow-[0_8px_30px_rgba(27,77,62,0.08)] focus-within:ring-2 focus-within:ring-bilinc-primary/25 focus-within:border-bilinc-primary transition"
    : "flex items-center gap-1 bg-bilinc-surface border border-bilinc-border rounded-full pl-4 pr-1 py-1 focus-within:ring-2 focus-within:ring-bilinc-primary/30 focus-within:border-bilinc-primary transition";
  const iconClass = hero ? "w-5 h-5" : "w-4 h-4";
  const inputClass = hero
    ? "flex-1 min-w-0 h-11 bg-transparent text-base text-bilinc-text outline-none placeholder:text-bilinc-text-tertiary"
    : "flex-1 min-w-0 bg-transparent text-sm text-bilinc-text outline-none placeholder:text-bilinc-text-tertiary";

  return (
    <div ref={rootRef} className="relative w-full">
      <form
        onSubmit={(e) => { e.preventDefault(); submit(); }}
        role="search"
        className={formClass}
      >
        <svg className={`${iconClass} shrink-0 text-bilinc-text-tertiary pointer-events-none`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
        </svg>
        <input
          autoFocus={autoFocus}
          type="search"
          value={query}
          role="combobox"
          aria-expanded={showList}
          aria-controls={showList ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-opt-${active}` : undefined}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder={placeholder ?? t("nav.searchPlaceholder")}
          aria-label={t("nav.search")}
          className={inputClass}
        />
        {submitLabel ? (
          <button
            type="submit"
            className="shrink-0 rounded-xl bg-bilinc-primary px-6 py-3 text-sm font-semibold text-white transition-all duration-200 hover:opacity-90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bilinc-primary/40"
          >
            {submitLabel}
          </button>
        ) : (
          <button
            type="submit"
            aria-label={t("nav.search")}
            className="shrink-0 flex items-center justify-center w-8 h-8 rounded-full bg-bilinc-primary text-white transition hover:opacity-90 active:scale-90 focus:outline-none focus:ring-2 focus:ring-bilinc-primary/40"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
            </svg>
          </button>
        )}
      </form>

      {(showList || showLoading) && (
        <div className="absolute z-50 left-0 right-0 mt-1 bg-bilinc-surface border border-bilinc-border rounded-xl shadow-lg overflow-hidden py-1">
          {showList ? (
            <ul id={listId} role="listbox" aria-label={t("nav.search")}>
              {items.map((s, i) => (
                <li key={s.id} id={`${listId}-opt-${i}`} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => go(`/isletme/${s.id}`)}
                    className={`w-full px-4 py-2.5 text-left flex flex-col transition ${i === active ? "bg-bilinc-surface-secondary" : "hover:bg-bilinc-surface-secondary"}`}
                  >
                    <span className="text-sm font-medium text-bilinc-text truncate">{s.name}</span>
                    {s.subtitle && <span className="text-xs text-bilinc-text-tertiary truncate">{s.subtitle}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div role="status" aria-live="polite" className="flex items-center gap-2 px-4 py-3 text-sm text-bilinc-text-tertiary">
              <Spinner className="w-4 h-4" />
              {t("search:status.searching")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
