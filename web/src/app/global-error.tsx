"use client";

import { useEffect } from "react";
import { captureException } from "@/lib/crashReporting";

/**
 * Last-resort boundary for crashes in the root layout itself (where the
 * I18nProvider, fonts and globals.css are NOT available). Must render its own
 * <html>/<body> and cannot use `t()` — copy is hardcoded Turkish (canonical
 * locale) with inline styles so it survives a total style/provider failure.
 */
export default function GlobalError({
  error,
  reset,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  reset?: () => void;
  unstable_retry?: () => void;
}) {
  useEffect(() => {
    // Forward to Sentry (no-op→console.error when no DSN).
    captureException(error, { digest: error.digest, boundary: "global" });
  }, [error]);

  const retry = unstable_retry ?? reset;

  return (
    <html lang="tr">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
          background: "#faf8f5",
          color: "#1c1917",
          padding: "24px",
        }}
      >
        <div style={{ maxWidth: "28rem", textAlign: "center" }}>
          <h1 style={{ fontSize: "1.5rem", fontWeight: 600, margin: "0 0 8px" }}>
            Bir şeyler ters gitti
          </h1>
          <p style={{ fontSize: "0.95rem", color: "#57534e", margin: "0 0 24px" }}>
            Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.
          </p>
          <div style={{ display: "flex", gap: "12px", justifyContent: "center", flexWrap: "wrap" }}>
            {retry && (
              <button
                type="button"
                onClick={() => retry()}
                style={{
                  padding: "10px 20px",
                  borderRadius: "8px",
                  border: "none",
                  background: "#16a34a",
                  color: "#fff",
                  fontSize: "0.9rem",
                  cursor: "pointer",
                }}
              >
                Tekrar dene
              </button>
            )}
            {/* Intentional hard navigation (not next/link): global-error replaces
                the root layout, so a full document reload is the reliable way to
                recover from a corrupted root tree. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              style={{
                padding: "10px 20px",
                borderRadius: "8px",
                border: "1px solid #e7e5e4",
                color: "#1c1917",
                fontSize: "0.9rem",
                textDecoration: "none",
              }}
            >
              Ana sayfaya dön
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
