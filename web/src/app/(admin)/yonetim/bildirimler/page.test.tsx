import { test, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// The inbound moderation queue: surfaces what users flagged (with an inline
// content preview) so an admin can hide the content and resolve the report in a
// single atomic decide_report call.

vi.mock("@/lib/database", () => ({
  DatabaseService: {
    getContentReports: vi.fn(),
    decideReport: vi.fn(),
  },
}));

import { DatabaseService } from "@/lib/database";
import { ToastProvider } from "@/components/ui/Toast";
import AdminReportsPage from "@/app/(admin)/yonetim/bildirimler/page";

const db = DatabaseService as unknown as {
  getContentReports: ReturnType<typeof vi.fn>;
  decideReport: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  db.getContentReports.mockReset().mockResolvedValue([
    {
      id: "rep1",
      content_type: "review",
      content_id: "rv1",
      reason: "harassment",
      note: null,
      status: "pending",
      created_at: "2026-06-20T10:00:00Z",
      reporter: { username: "alice" },
      preview: "an abusive review body",
    },
    {
      id: "rep2",
      content_type: "fact",
      content_id: "ft1",
      reason: "false_info",
      note: "wrong",
      status: "pending",
      created_at: "2026-06-21T10:00:00Z",
      reporter: { username: "bob" },
      preview: "a bogus fact statement",
    },
  ]);
  db.decideReport.mockReset().mockResolvedValue(undefined);
});

function renderPage() {
  return render(<ToastProvider><AdminReportsPage /></ToastProvider>);
}

test("lists pending reports with an inline content preview", async () => {
  renderPage();
  expect(await screen.findByTestId("admin-report-row-rep1")).toBeInTheDocument();
  expect(screen.getByText("an abusive review body")).toBeInTheDocument();
  expect(screen.getByText("a bogus fact statement")).toBeInTheDocument();
});

test("hiding a report resolves it atomically via decideReport", async () => {
  renderPage();
  fireEvent.click(await screen.findByTestId("admin-report-hide-rep1"));
  await waitFor(() => expect(db.decideReport).toHaveBeenCalledWith("rep1", "hide"));
  expect(await screen.findByTestId("toast-success")).toBeInTheDocument();
});

test("dismissing a report calls decideReport with dismiss", async () => {
  renderPage();
  fireEvent.click(await screen.findByTestId("admin-report-dismiss-rep1"));
  await waitFor(() => expect(db.decideReport).toHaveBeenCalledWith("rep1", "dismiss"));
});

test("a failed decision surfaces an error toast", async () => {
  db.decideReport.mockRejectedValue(new Error("rls"));
  renderPage();
  fireEvent.click(await screen.findByTestId("admin-report-hide-rep1"));
  expect(await screen.findByTestId("toast-error")).toBeInTheDocument();
});

test("paging forward requests the next offset", async () => {
  // A full page (PAGE_SIZE rows) is needed for "next" to enable (hasMore).
  db.getContentReports.mockResolvedValue(
    Array.from({ length: 50 }, (_, i) => ({
      id: `rep${i}`,
      content_type: "review",
      content_id: `rv${i}`,
      reason: "spam",
      note: null,
      status: "pending",
      created_at: "2026-06-20T10:00:00Z",
      reporter: { username: "u" },
      preview: "x",
    })),
  );
  renderPage();
  await screen.findByTestId("admin-report-row-rep0");
  fireEvent.click(screen.getByTestId("admin-page-next"));
  // page 1 → offset 50 (PAGE_SIZE), still filtered to the default 'pending' tab
  await waitFor(() =>
    expect(db.getContentReports).toHaveBeenLastCalledWith(50, 50, "pending"),
  );
});

test("switching to the 'all' tab drops the status filter", async () => {
  renderPage();
  await screen.findByTestId("admin-report-row-rep1");
  fireEvent.click(screen.getByTestId("admin-filter-all"));
  await waitFor(() =>
    expect(db.getContentReports).toHaveBeenLastCalledWith(50, 0, undefined),
  );
});
