import { test, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// The /yonetim/fotolar queue must surface a moderation outcome — approve flips
// the photo to 'active' via decide_listing_photo, reject to 'rejected' — with a
// toast either way. Mirrors the yorumlar/bildirimler queue-page contract.

vi.mock("@/lib/database", () => ({
  DatabaseService: {
    getPendingListingPhotos: vi.fn(),
    decideListingPhoto: vi.fn(),
  },
}));

import { DatabaseService } from "@/lib/database";
import { ToastProvider } from "@/components/ui/Toast";
import AdminListingPhotosPage from "@/app/(admin)/yonetim/fotolar/page";

const db = DatabaseService as unknown as {
  getPendingListingPhotos: ReturnType<typeof vi.fn>;
  decideListingPhoto: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  db.getPendingListingPhotos.mockReset();
  db.decideListingPhoto.mockReset();
  db.getPendingListingPhotos.mockResolvedValue([
    {
      id: "ph1",
      listing_id: "l1",
      url: "https://sb.co/storage/v1/object/public/listing-photos/listings/l1/1.webp",
      source: "user",
      status: "pending",
      created_at: "2026-07-11T10:00:00Z",
      listing: { id: "l1", name: "Test İşletme" },
    },
  ]);
});

function renderPage() {
  return render(<ToastProvider><AdminListingPhotosPage /></ToastProvider>);
}

test("approve flips the photo to active and surfaces a saved toast", async () => {
  db.decideListingPhoto.mockResolvedValue(undefined);
  renderPage();
  const btn = await screen.findByTestId("admin-photo-approve-ph1");
  fireEvent.click(btn);
  expect(await screen.findByTestId("toast-success")).toBeInTheDocument();
  expect(db.decideListingPhoto).toHaveBeenCalledWith(expect.objectContaining({ id: "ph1", url: expect.stringContaining("listing-photos/") }), "active");
});

test("reject flips the photo to rejected", async () => {
  db.decideListingPhoto.mockResolvedValue(undefined);
  renderPage();
  const btn = await screen.findByTestId("admin-photo-reject-ph1");
  fireEvent.click(btn);
  expect(await screen.findByTestId("toast-success")).toBeInTheDocument();
  expect(db.decideListingPhoto).toHaveBeenCalledWith(expect.objectContaining({ id: "ph1", url: expect.stringContaining("listing-photos/") }), "rejected");
});

test("a failed decision surfaces an error toast", async () => {
  db.decideListingPhoto.mockRejectedValue(new Error("not authorized"));
  renderPage();
  const btn = await screen.findByTestId("admin-photo-approve-ph1");
  fireEvent.click(btn);
  expect(await screen.findByTestId("toast-error")).toBeInTheDocument();
});

test("empty queue renders the empty state", async () => {
  db.getPendingListingPhotos.mockResolvedValue([]);
  renderPage();
  expect(await screen.findByTestId("admin-photos-empty")).toBeInTheDocument();
});

test("a fetch failure renders a distinct error state (not 'all clear') + toast", async () => {
  db.getPendingListingPhotos.mockRejectedValue(new Error("rls denied"));
  renderPage();
  expect(await screen.findByTestId("admin-photos-error")).toBeInTheDocument();
  expect(screen.queryByTestId("admin-photos-empty")).not.toBeInTheDocument();
  // StrictMode may mount the effect twice → tolerate ≥1 toast.
  expect((await screen.findAllByTestId("toast-error")).length).toBeGreaterThanOrEqual(1);
});

test("double-clicking approve only fires one decision (in-flight guard)", async () => {
  let resolve!: () => void;
  db.decideListingPhoto.mockReturnValue(new Promise<void>((r) => { resolve = () => r(); }));
  renderPage();
  const btn = await screen.findByTestId("admin-photo-approve-ph1");
  fireEvent.click(btn);
  fireEvent.click(btn);
  resolve();
  await screen.findByTestId("toast-success");
  expect(db.decideListingPhoto).toHaveBeenCalledTimes(1);
});
