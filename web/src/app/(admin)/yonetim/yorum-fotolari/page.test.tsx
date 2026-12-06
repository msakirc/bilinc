import { test, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// The /yonetim/yorum-fotolari queue moderates user review photos: approve flips to
// 'active' via decide_review_photo, reject to 'rejected' (+ storage purge), with a
// toast either way. Mirrors the /yonetim/fotolar storefront-photo queue contract.

vi.mock("@/lib/database", () => ({
  DatabaseService: {
    getPendingReviewPhotos: vi.fn(),
    decideReviewPhoto: vi.fn(),
  },
}));

import { DatabaseService } from "@/lib/database";
import { ToastProvider } from "@/components/ui/Toast";
import AdminReviewPhotosPage from "@/app/(admin)/yonetim/yorum-fotolari/page";

const db = DatabaseService as unknown as {
  getPendingReviewPhotos: ReturnType<typeof vi.fn>;
  decideReviewPhoto: ReturnType<typeof vi.fn>;
};

const PHOTO = {
  id: "rp1",
  review_id: "r1",
  url: "https://sb.co/storage/v1/object/public/review-photos/reviews/r1/1.webp",
  source: "user",
  status: "pending",
  created_at: "2026-07-14T10:00:00Z",
  review: { id: "r1", listing_id: "l1", listings: { id: "l1", name: "Test İşletme" } },
};

beforeEach(() => {
  db.getPendingReviewPhotos.mockReset();
  db.decideReviewPhoto.mockReset();
  db.getPendingReviewPhotos.mockResolvedValue([PHOTO]);
});

function renderPage() {
  return render(<ToastProvider><AdminReviewPhotosPage /></ToastProvider>);
}

test("approve flips the photo to active and surfaces a saved toast", async () => {
  db.decideReviewPhoto.mockResolvedValue(undefined);
  renderPage();
  const btn = await screen.findByTestId("admin-review-photo-approve-rp1");
  fireEvent.click(btn);
  expect(await screen.findByTestId("toast-success")).toBeInTheDocument();
  expect(db.decideReviewPhoto).toHaveBeenCalledWith({ id: "rp1", url: PHOTO.url }, "active");
});

test("reject flips the photo to rejected", async () => {
  db.decideReviewPhoto.mockResolvedValue(undefined);
  renderPage();
  const btn = await screen.findByTestId("admin-review-photo-reject-rp1");
  fireEvent.click(btn);
  expect(await screen.findByTestId("toast-success")).toBeInTheDocument();
  expect(db.decideReviewPhoto).toHaveBeenCalledWith({ id: "rp1", url: PHOTO.url }, "rejected");
});

test("a failed decision surfaces an error toast", async () => {
  db.decideReviewPhoto.mockRejectedValue(new Error("not authorized"));
  renderPage();
  const btn = await screen.findByTestId("admin-review-photo-approve-rp1");
  fireEvent.click(btn);
  expect(await screen.findByTestId("toast-error")).toBeInTheDocument();
});

test("empty queue renders the empty state", async () => {
  db.getPendingReviewPhotos.mockResolvedValue([]);
  renderPage();
  expect(await screen.findByTestId("admin-review-photos-empty")).toBeInTheDocument();
});

test("a fetch failure renders a distinct error state, NOT the 'all clear' empty state", async () => {
  db.getPendingReviewPhotos.mockRejectedValue(new Error("permission denied"));
  renderPage();
  expect(await screen.findByTestId("admin-review-photos-error")).toBeInTheDocument();
  expect(screen.queryByTestId("admin-review-photos-empty")).not.toBeInTheDocument();
  // StrictMode may mount the fetch effect twice → tolerate ≥1 toast.
  expect((await screen.findAllByTestId("toast-error")).length).toBeGreaterThanOrEqual(1);
});

test("double-clicking approve fires exactly one decision (busy guard)", async () => {
  let resolveDecide!: () => void;
  db.decideReviewPhoto.mockReturnValue(new Promise<void>((r) => { resolveDecide = () => r(); }));
  renderPage();
  const btn = await screen.findByTestId("admin-review-photo-approve-rp1");
  fireEvent.click(btn);
  fireEvent.click(btn);
  resolveDecide();
  expect(db.decideReviewPhoto).toHaveBeenCalledTimes(1);
});
