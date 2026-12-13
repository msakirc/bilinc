"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useLanguage } from "@/i18n/useLanguage";
import { useAuthStore } from "@/store/auth";
import { useDismiss } from "@/hooks/useDismiss";
import { Logo } from "@/components/ui/Logo";
import { Container } from "@/components/ui/Container";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { ThemeToggle } from "./ThemeToggle";
import { MegaMenu } from "./MegaMenu";
import { SiteSearch } from "./SiteSearch";

const navLink =
  "text-sm font-medium text-bilinc-text-secondary hover:text-bilinc-text transition";

export function Navbar() {
  const { t } = useTranslation();
  const { language, setLanguage } = useLanguage();
  const { user, initialized, initialize, signOut } = useAuthStore();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const langRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (!initialized) initialize();
  }, [initialized, initialize]);

  useDismiss(dropdownRef, dropdownOpen, () => setDropdownOpen(false));
  useDismiss(langRef, langOpen, () => setLangOpen(false));

  // Esc closes every open overlay — expected on any popover/menu.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setMenuOpen(false);
      setSearchOpen(false);
      setDropdownOpen(false);
      setLangOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      setDropdownOpen(false);
      router.push("/");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header className="sticky top-0 z-40 bg-bilinc-surface/80 backdrop-blur-md border-b border-bilinc-border">
      <Container>
        <div className="flex items-center justify-between h-[68px] gap-7">
          <div className="shrink-0">
            <Logo />
          </div>

          {/* Desktop nav — new IA */}
          <nav className="hidden md:flex items-center gap-6">
            <Link href="/" className={navLink}>{t("common:nav.discover")}</Link>
            <MegaMenu />
            <Link href="/ara" className={navLink}>{t("common:nav.facts")}</Link>
          </nav>

          {/* Persistent inline search (with live autocomplete) */}
          <div className="hidden lg:block flex-1 max-w-[320px]">
            <SiteSearch />
          </div>

          {/* Right cluster */}
          <div className="flex items-center gap-3">
            <Link
              href="/ara"
              className={`${buttonClasses("amber", "md")} max-md:hidden`}
            >
              {t("common:nav.reportFact")}
            </Link>

            <ThemeToggle />

            <div className="relative" ref={langRef}>
              <button
                onClick={() => setLangOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={langOpen}
                aria-label={t("common:language.label")}
                className="flex items-center gap-1 px-2 py-2 rounded-lg text-sm font-medium text-bilinc-text-secondary hover:text-bilinc-text hover:bg-bilinc-surface-secondary transition"
              >
                {language === "tr" ? "TR" : "EN"}
                <svg className="w-3.5 h-3.5 opacity-60" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 9l6 6 6-6" />
                </svg>
              </button>
              {langOpen && (
                <div role="menu" className="absolute right-0 mt-2 w-36 bg-bilinc-surface border border-bilinc-border rounded-xl shadow-lg p-1 z-50">
                  <button
                    role="menuitem"
                    onClick={() => { setLanguage("tr"); setLangOpen(false); }}
                    className="w-full text-left px-3 py-2 text-sm text-bilinc-text rounded-lg hover:bg-bilinc-surface-secondary transition"
                  >
                    {t("common:language.turkish")}
                  </button>
                  <button
                    role="menuitem"
                    onClick={() => { setLanguage("en"); setLangOpen(false); }}
                    className="w-full text-left px-3 py-2 text-sm text-bilinc-text rounded-lg hover:bg-bilinc-surface-secondary transition"
                  >
                    {t("common:language.english")}
                  </button>
                </div>
              )}
            </div>

            {initialized && user ? (
              <div className="relative" ref={dropdownRef}>
                <button
                  onClick={() => setDropdownOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={dropdownOpen}
                  aria-label={t("common:nav.accountMenu")}
                  className="flex items-center gap-2 px-2 py-2 rounded-lg hover:bg-bilinc-surface-secondary transition"
                >
                  <span className="w-7 h-7 rounded-full bg-bilinc-primary flex items-center justify-center text-white text-xs font-bold">
                    {user.username[0].toUpperCase()}
                  </span>
                  <span className="hidden sm:inline text-sm text-bilinc-text">{user.username}</span>
                </button>
                {dropdownOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-52 bg-bilinc-surface border border-bilinc-border rounded-xl shadow-lg overflow-hidden z-50"
                  >
                    <Link role="menuitem" href="/aktivite" onClick={() => setDropdownOpen(false)} className="block px-4 py-3 text-sm text-bilinc-text hover:bg-bilinc-surface-secondary transition">{t("common:nav.activity")}</Link>
                    <Link role="menuitem" href="/engellenenler" onClick={() => setDropdownOpen(false)} className="block px-4 py-3 text-sm text-bilinc-text hover:bg-bilinc-surface-secondary transition">{t("common:nav.blockedUsers")}</Link>
                    <Link role="menuitem" href="/hesap" onClick={() => setDropdownOpen(false)} className="block px-4 py-3 text-sm text-bilinc-text hover:bg-bilinc-surface-secondary transition">{t("settings:account.title")}</Link>
                    {user.user_type === "business_owner" && (
                      <Link role="menuitem" href="/panel" onClick={() => setDropdownOpen(false)} className="block px-4 py-3 text-sm text-bilinc-text hover:bg-bilinc-surface-secondary transition">{t("common:nav.businessPanel")}</Link>
                    )}
                    {user.user_type === "admin" && (
                      <Link role="menuitem" href="/yonetim" onClick={() => setDropdownOpen(false)} className="block px-4 py-3 text-sm text-bilinc-text hover:bg-bilinc-surface-secondary transition">{t("common:nav.adminPanel")}</Link>
                    )}
                    <button
                      role="menuitem"
                      onClick={handleSignOut}
                      disabled={signingOut}
                      className="w-full text-left px-4 py-3 text-sm text-bilinc-disputed hover:bg-bilinc-surface-secondary transition border-t border-bilinc-border disabled:opacity-60"
                    >
                      {signingOut ? t("common:status.loading") : t("common:nav.logout")}
                    </button>
                  </div>
                )}
              </div>
            ) : initialized ? (
              <div className="hidden sm:flex items-center gap-1">
                <Link href="/giris" className={`${navLink} px-3 py-2`}>{t("common:nav.login")}</Link>
                <Link href="/kayit" className={buttonClasses("primary", "md")}>{t("common:nav.register")}</Link>
              </div>
            ) : null}

            {/* Mobile search toggle */}
            <button
              onClick={() => { setSearchOpen((v) => !v); setMenuOpen(false); }}
              aria-label={t("common:nav.search")}
              aria-expanded={searchOpen}
              className="lg:hidden p-2 rounded-lg text-bilinc-text hover:bg-bilinc-surface-secondary transition-colors duration-200 active:scale-95"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
              </svg>
            </button>

            {/* Mobile menu button */}
            <button
              onClick={() => { setMenuOpen((v) => !v); setSearchOpen(false); }}
              aria-label={t("common:nav.menu")}
              aria-expanded={menuOpen}
              className="md:hidden p-2 rounded-lg text-bilinc-text hover:bg-bilinc-surface-secondary transition-colors duration-200 active:scale-95"
            >
              <svg className="w-5 h-5 text-bilinc-text" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {menuOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
          </div>
        </div>

        {/* Mobile search row (toggled) — same autocomplete as desktop */}
        {searchOpen && (
          <div className="lg:hidden border-t border-bilinc-border py-3">
            <SiteSearch autoFocus onNavigate={() => setSearchOpen(false)} />
          </div>
        )}

        {/* Mobile menu */}
        {menuOpen && (
          <div className="md:hidden border-t border-bilinc-border py-3 space-y-1">
            <Link href="/" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-sm text-bilinc-text-secondary hover:text-bilinc-text">{t("common:nav.discover")}</Link>
            <Link href="/ara" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-sm text-bilinc-text-secondary hover:text-bilinc-text">{t("common:nav.categories")}</Link>
            <Link href="/ara" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-sm text-bilinc-text-secondary hover:text-bilinc-text">{t("common:nav.facts")}</Link>
            <Link href="/ara" onClick={() => setMenuOpen(false)} className={`${buttonClasses("amber", "md")} mx-3 mt-1`}>{t("common:nav.reportFact")}</Link>
            {/* Auth lives in the right cluster from sm up; below sm it only fits
                here, in the menu. Logged-in users get the avatar dropdown, which
                stays visible on mobile. */}
            {initialized && !user && (
              <div className="sm:hidden flex flex-col gap-1 pt-2 mt-2 border-t border-bilinc-border">
                <Link href="/giris" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-sm text-bilinc-text-secondary hover:text-bilinc-text">{t("common:nav.login")}</Link>
                <Link href="/kayit" onClick={() => setMenuOpen(false)} className={`${buttonClasses("primary", "md")} mx-3`}>{t("common:nav.register")}</Link>
              </div>
            )}
          </div>
        )}
      </Container>
    </header>
  );
}
