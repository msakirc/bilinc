"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DatabaseService } from "@/lib/database";
import type { User } from "@/lib/types";

interface AdminSidebarProps {
  user: User;
}

const navItems = [
  {
    labelKey: "admin:sidebar.dashboard",
    href: "/yonetim",
    testid: "dashboard",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.users",
    href: "/yonetim/kullanicilar",
    testid: "users",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.listings",
    href: "/yonetim/isletmeler",
    testid: "listings",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.reviews",
    href: "/yonetim/yorumlar",
    testid: "reviews",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.facts",
    href: "/yonetim/bilgiler",
    testid: "facts",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.claims",
    href: "/yonetim/talepler",
    testid: "claims",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.edits",
    href: "/yonetim/duzenlemeler",
    testid: "edits",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.reports",
    href: "/yonetim/bildirimler",
    testid: "reports",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 2H21l-3 6 3 6h-8.5l-1-2H5a2 2 0 00-2 2z" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.photos",
    href: "/yonetim/fotolar",
    testid: "photos",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.reviewPhotos",
    href: "/yonetim/yorum-fotolari",
    testid: "review-photos",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 4v16M17 4v16M3 8h4m10 0h4M3 12h18M3 16h4m10 0h4M4 20h16a1 1 0 001-1V5a1 1 0 00-1-1H4a1 1 0 00-1 1v14a1 1 0 001 1z" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.suggestions",
    href: "/yonetim/oneriler",
    testid: "suggestions",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v3m0 0v3m0-3h3m-3 0H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.audit",
    href: "/yonetim/kayitlar",
    testid: "audit",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
      </svg>
    ),
  },
  {
    labelKey: "admin:sidebar.ownership",
    href: "/yonetim/sahiplik",
    testid: "nav-sahiplik",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
      </svg>
    ),
  },
];

export function AdminSidebar({ user }: AdminSidebarProps) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openReports, setOpenReports] = useState(0);
  const [openSuggestions, setOpenSuggestions] = useState(0);
  const [openPhotos, setOpenPhotos] = useState(0);
  const [openReviewPhotos, setOpenReviewPhotos] = useState(0);

  // Surface the pending backlog as a badge on the Reports + Suggestions nav items.
  // Refetch on navigation AND when an admin page signals a decision (custom event),
  // so the badge doesn't go stale after approve/reject without a full reload.
  useEffect(() => {
    const refresh = () => {
      DatabaseService.getOpenReportCount().then(setOpenReports).catch(() => {});
      DatabaseService.getOpenSuggestionCount().then(setOpenSuggestions).catch(() => {});
      DatabaseService.getPendingListingPhotoCount().then(setOpenPhotos).catch(() => {});
      DatabaseService.getPendingReviewPhotoCount().then(setOpenReviewPhotos).catch(() => {});
    };
    refresh();
    window.addEventListener("bilinc:admin-counts-changed", refresh);
    return () => window.removeEventListener("bilinc:admin-counts-changed", refresh);
  }, [pathname]);

  const isActive = (href: string) => {
    if (href === "/yonetim") return pathname === "/yonetim";
    return pathname.startsWith(href);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* User info */}
      <div className="p-6 border-b border-bilinc-border">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-bilinc-disputed flex items-center justify-center text-white font-bold">
            {user.username[0].toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-bilinc-text truncate">{user.display_name || user.username}</p>
            <p data-testid="admin-user-role" className="font-serif text-xs text-bilinc-disputed font-medium">{t("admin:sidebar.role")}</p>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 py-4 px-3 space-y-1">
        {navItems.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            data-testid={`admin-nav-${item.testid}`}
            onClick={() => setMobileOpen(false)}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition ${
              isActive(item.href)
                ? "bg-bilinc-primary-light text-bilinc-primary"
                : "text-bilinc-text-secondary hover:text-bilinc-text hover:bg-bilinc-surface-secondary"
            }`}
          >
            {item.icon}
            <span>{t(item.labelKey)}</span>
            {item.testid === "reports" && openReports > 0 && (
              <span
                data-testid="admin-reports-badge"
                className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-bilinc-disputed text-white text-xs font-bold"
              >
                {openReports > 99 ? "99+" : openReports}
              </span>
            )}
            {item.testid === "suggestions" && openSuggestions > 0 && (
              <span
                data-testid="admin-suggestions-badge"
                className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-bilinc-disputed text-white text-xs font-bold"
              >
                {openSuggestions > 99 ? "99+" : openSuggestions}
              </span>
            )}
            {item.testid === "photos" && openPhotos > 0 && (
              <span
                data-testid="admin-photos-badge"
                className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-bilinc-disputed text-white text-xs font-bold"
              >
                {openPhotos > 99 ? "99+" : openPhotos}
              </span>
            )}
            {item.testid === "review-photos" && openReviewPhotos > 0 && (
              <span
                data-testid="admin-review-photos-badge"
                className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-bilinc-disputed text-white text-xs font-bold"
              >
                {openReviewPhotos > 99 ? "99+" : openReviewPhotos}
              </span>
            )}
          </Link>
        ))}
      </nav>

      {/* Back to site */}
      <div className="p-4 border-t border-bilinc-border">
        <Link
          href="/"
          className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-bilinc-text-secondary hover:text-bilinc-text hover:bg-bilinc-surface-secondary transition"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 17l-5-5m0 0l5-5m-5 5h12" />
          </svg>
          <span>{t("common:nav.backToSite")}</span>
        </Link>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile hamburger */}
      <button
        onClick={() => setMobileOpen(!mobileOpen)}
        aria-label={t("common:nav.menu")}
        aria-expanded={mobileOpen}
        className="fixed top-4 left-4 z-50 p-2 rounded-lg bg-bilinc-surface border border-bilinc-border lg:hidden"
      >
        <svg className="w-5 h-5 text-bilinc-text" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          {mobileOpen ? (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          ) : (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
          )}
        </svg>
      </button>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Mobile sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-bilinc-surface border-r border-bilinc-border transform transition-transform lg:hidden ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Desktop sidebar */}
      <aside className="hidden lg:block fixed inset-y-0 left-0 w-64 bg-bilinc-surface border-r border-bilinc-border z-20">
        {sidebarContent}
      </aside>
    </>
  );
}
