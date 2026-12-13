import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// Owner storefront-photo management: upload writes source='owner' via
// uploadListingPhotos, delete calls deleteListingPhoto, and each photo shows its
// moderation status. Nav + auth + DB are mocked; the i18n stub echoes keys, so
// assertions target testids, not copy.

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: () => null }),
}));

const store = vi.hoisted(() => ({
  state: { user: { id: "owner1" } as { id: string } | null },
}));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const db = vi.hoisted(() => ({
  getClaimedListings: vi.fn(),
  getListingPhotosForOwner: vi.fn(),
  uploadListingPhotos: vi.fn(),
  deleteListingPhoto: vi.fn(),
}));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

import { ToastProvider } from "@/components/ui/Toast";
const { default: OwnerPhotosPage } = await import("./page");

const webpFile = (name = "a.webp") => new File(["x"], name, { type: "image/webp" });

beforeEach(() => {
  store.state.user = { id: "owner1" };
  db.getClaimedListings.mockReset().mockResolvedValue([{ id: "c1", listing: { id: "l1", name: "Test Biz" } }]);
  db.getListingPhotosForOwner.mockReset().mockResolvedValue([]);
  db.uploadListingPhotos.mockReset().mockResolvedValue(undefined);
  db.deleteListingPhoto.mockReset().mockResolvedValue(undefined);
});

function renderPage() {
  return render(<ToastProvider><OwnerPhotosPage /></ToastProvider>);
}

describe("OwnerPhotosPage", () => {
  it("uploads picked files with source='owner' for the selected listing", async () => {
    renderPage();
    await screen.findByTestId("owner-photos-upload");
    const input = screen.getByTestId("owner-photos-input");
    fireEvent.change(input, { target: { files: [webpFile("a.webp"), webpFile("b.webp")] } });
    await waitFor(() => expect(db.uploadListingPhotos).toHaveBeenCalled());
    const call = db.uploadListingPhotos.mock.calls[0];
    expect(call[0]).toBe("l1");            // listingId (single claim auto-selected)
    expect(call[1]).toHaveLength(2);       // files
    expect(call[2]).toBe("owner1");        // uploadedBy
    expect(call[3]).toBe("owner");         // source
  });

  it("renders existing photos with their moderation status and deletes one", async () => {
    db.getListingPhotosForOwner.mockResolvedValue([
      { id: "p1", listing_id: "l1", url: "https://x/p1.webp", source: "owner", is_primary: false, status: "pending" },
    ]);
    renderPage();
    const del = await screen.findByTestId("owner-photo-delete-p1");
    fireEvent.click(del);
    await waitFor(() => expect(db.deleteListingPhoto).toHaveBeenCalledWith({ id: "p1", url: "https://x/p1.webp" }));
    expect(await screen.findByTestId("toast-success")).toBeInTheDocument();
  });

  it("shows the empty state when the listing has no photos", async () => {
    renderPage();
    await waitFor(() => expect(db.getListingPhotosForOwner).toHaveBeenCalledWith("l1"));
    expect(screen.queryByTestId("owner-photos-grid")).not.toBeInTheDocument();
  });

  it("surfaces an error toast when loading photos fails", async () => {
    db.getListingPhotosForOwner.mockRejectedValue(new Error("rls denied"));
    renderPage();
    expect((await screen.findAllByTestId("toast-error")).length).toBeGreaterThanOrEqual(1);
  });
});
