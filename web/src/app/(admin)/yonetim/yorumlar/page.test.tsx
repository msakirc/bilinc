import { test, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// Proves the M3 guarantee: a moderation action surfaces feedback — a saved
// toast on success, an error toast on failure — instead of failing silently.

vi.mock("@/lib/database", () => ({
  DatabaseService: {
    getAllReviewsAdmin: vi.fn(),
    getFlaggedReviews: vi.fn(),
    updateReviewStatus: vi.fn(),
  },
}));

import { DatabaseService } from "@/lib/database";
import { ToastProvider } from "@/components/ui/Toast";
import AdminReviewsPage from "@/app/(admin)/yonetim/yorumlar/page";

const db = DatabaseService as unknown as {
  getAllReviewsAdmin: ReturnType<typeof vi.fn>;
  getFlaggedReviews: ReturnType<typeof vi.fn>;
  updateReviewStatus: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  db.getAllReviewsAdmin.mockReset();
  db.getFlaggedReviews.mockReset();
  db.updateReviewStatus.mockReset();
  db.getAllReviewsAdmin.mockResolvedValue([
    {
      id: "rv1",
      listing_id: "l1",
      user_id: "u1",
      rating: 2,
      content: "a review",
      status: "active",
      is_flagged: false,
      created_at: "2026-06-20T10:00:00Z",
      user: { username: "u" },
      listing: { name: "L" },
    },
  ]);
  db.getFlaggedReviews.mockResolvedValue([]);
});

function renderPage() {
  return render(<ToastProvider><AdminReviewsPage /></ToastProvider>);
}

test("a failed status change surfaces an error toast", async () => {
  db.updateReviewStatus.mockRejectedValue(new Error("rls denied"));
  renderPage();
  const select = await screen.findByTestId("admin-review-status-rv1");
  fireEvent.change(select, { target: { value: "removed" } });
  expect(await screen.findByTestId("toast-error")).toBeInTheDocument();
});

test("a successful status change surfaces a saved toast", async () => {
  db.updateReviewStatus.mockResolvedValue(undefined);
  renderPage();
  const select = await screen.findByTestId("admin-review-status-rv1");
  fireEvent.change(select, { target: { value: "hidden" } });
  expect(await screen.findByTestId("toast-success")).toBeInTheDocument();
  expect(db.updateReviewStatus).toHaveBeenCalledWith("rv1", "hidden");
});
