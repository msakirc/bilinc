"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "@/store/auth";
import { DatabaseService } from "@/lib/database";

type Reason = "spam" | "offensive" | "false_info" | "harassment" | "other";
const REASONS: Reason[] = ["spam", "offensive", "false_info", "harassment", "other"];

interface ReportButtonProps {
  contentType: "review" | "fact" | "listing_photo";
  contentId: string;
  /** When known, hides the control on the viewer's own content + enables block. */
  authorId?: string;
  authorName?: string;
  /** Called after a successful block so the parent can hide the author's content. */
  onBlocked?: (authorId: string) => void;
}

// Web parity for mobile's ContentReportControl. A low-emphasis "Şikayet et" flag
// opens a reason picker (with an optional detail note) and, when the author is
// known, a block action. Writes go through RLS (reporter/blocker pinned to
// auth.uid()). Feedback is rendered inline so the control is self-contained and
// does not depend on a surrounding ToastProvider.
export function ReportButton({ contentType, contentId, authorId, authorName, onBlocked }: ReportButtonProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState("");
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const prevFocus = useRef<HTMLElement | null>(null);

  // Modal focus management: focus the dialog on open (so Escape/Tab land inside
  // and AT announces it), return focus to the trigger on close.
  useEffect(() => {
    if (open) {
      prevFocus.current = document.activeElement as HTMLElement;
      dialogRef.current?.focus();
    } else {
      prevFocus.current?.focus?.();
    }
  }, [open]);

  // Nothing to moderate on your own content.
  if (user && authorId && user.id === authorId) return null;

  // Block is offered only where the parent can actually react to it (passes
  // onBlocked + filters the author out) — e.g. the business-detail lists. On
  // home teaser cards (no filtering) we stay report-only to avoid a block that
  // claims to hide content but doesn't.
  const canBlock = !!authorId && !!onBlocked;

  const openPicker = () => {
    if (!user) {
      router.push("/giris");
      return;
    }
    setResult(null);
    setDetail("");
    setConfirmingBlock(false);
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    setConfirmingBlock(false);
  };

  const submit = async (reason: Reason) => {
    setBusy(true);
    try {
      const note = detail.trim();
      await DatabaseService.reportContent({ contentType, contentId, reason, ...(note ? { note } : {}) });
      setResult(t("common:moderation.reportedMessage"));
    } catch (err) {
      const code = (err as { code?: string })?.code;
      setResult(
        code === "23505"
          ? t("common:moderation.alreadyReported")
          : t("common:moderation.reportErrorMessage"),
      );
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };

  const doBlock = async () => {
    if (!authorId) return;
    setBusy(true);
    try {
      await DatabaseService.blockUser(authorId);
      onBlocked?.(authorId);
      setResult(t("common:moderation.blockedMessage"));
    } catch {
      setResult(t("common:moderation.blockErrorMessage"));
    } finally {
      setBusy(false);
      setOpen(false);
      setConfirmingBlock(false);
    }
  };

  return (
    <>
      <button
        type="button"
        data-testid={`report-trigger-${contentType}-${contentId}`}
        onClick={openPicker}
        aria-label={t("common:moderation.report")}
        className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] font-medium text-bilinc-text-tertiary hover:text-bilinc-text hover:bg-bilinc-surface-secondary transition"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
          <line x1="4" y1="22" x2="4" y2="15" />
        </svg>
        {t("common:moderation.report")}
      </button>

      {result && (
        <span role="status" data-testid="report-result" className="ml-2 text-[12px] text-bilinc-text-secondary">
          {result}
        </span>
      )}

      {open && (
        <div
          data-testid="report-backdrop"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4"
          onClick={close}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={t("common:moderation.reportTitle")}
            tabIndex={-1}
            data-testid="report-modal"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
            }}
            className="w-full sm:max-w-sm bg-bilinc-surface rounded-t-2xl sm:rounded-2xl border border-bilinc-border p-5 shadow-lg outline-none"
          >
            <div className="flex items-start justify-between">
              <h2 className="text-[15px] font-bold text-bilinc-text">{t("common:moderation.reportTitle")}</h2>
              <button
                type="button"
                onClick={close}
                aria-label={t("common:actions.close")}
                className="-mr-1 -mt-1 rounded-full p-1 text-bilinc-text-tertiary hover:text-bilinc-text hover:bg-bilinc-surface-secondary"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <p className="mt-1 mb-2 text-[13px] text-bilinc-text-tertiary">{t("common:moderation.reportSubtitle")}</p>
            <div className="flex flex-col">
              {REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  data-testid={`report-reason-${r}`}
                  disabled={busy}
                  onClick={() => submit(r)}
                  className="text-left py-2.5 text-[15px] text-bilinc-text border-b border-bilinc-border hover:text-bilinc-primary disabled:opacity-60"
                >
                  {t("common:moderation.reasons." + r)}
                </button>
              ))}
            </div>
            <textarea
              data-testid="report-detail"
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              maxLength={1000}
              rows={2}
              placeholder={t("common:moderation.detailPlaceholder")}
              className="mt-3 w-full rounded-lg border border-bilinc-border bg-bilinc-input px-3 py-2 text-[14px] text-bilinc-text resize-none"
            />

            {canBlock && (
              <div className="mt-3 pt-3 border-t border-bilinc-border">
                {!confirmingBlock ? (
                  <button
                    type="button"
                    data-testid="report-block"
                    onClick={() => setConfirmingBlock(true)}
                    className="text-[14px] font-medium text-bilinc-disputed hover:underline"
                  >
                    {t("common:moderation.block")}
                  </button>
                ) : (
                  <div>
                    <p className="text-[13px] text-bilinc-text-secondary mb-2">
                      {t("common:moderation.blockConfirmMessage", { name: authorName || "" })}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        data-testid="report-block-confirm"
                        disabled={busy}
                        onClick={doBlock}
                        className="rounded-lg bg-bilinc-disputed px-3 py-1.5 text-[14px] font-semibold text-white disabled:opacity-60"
                      >
                        {t("common:moderation.blockConfirmYes")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingBlock(false)}
                        className="rounded-lg px-3 py-1.5 text-[14px] text-bilinc-text-secondary hover:text-bilinc-text"
                      >
                        {t("common:actions.cancel")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
