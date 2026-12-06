import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor, fireEvent } from "@testing-library/react";

// Page wiring for the write-review screen: edit-mode prefill, edit-lock disable,
// not-found guard, router targets, title-clear, and the photo add/remove diff on
// both create and edit. DB + navigation are mocked; the setup-dom react-i18next
// stub makes t() echo keys, so assertions target roles/values/testids, not copy.

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), editId: null as string | null }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "L1" }),
  useRouter: () => ({ push: nav.push, replace: nav.replace, back: nav.back }),
  useSearchParams: () => ({ get: (k: string) => (k === "reviewId" ? nav.editId : null) }),
}));

const store = vi.hoisted(() => ({
  state: { user: { id: "me" } as { id: string } | null, initialized: true, initialize: vi.fn() },
}));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const db = vi.hoisted(() => ({
  getListing: vi.fn(),
  getReview: vi.fn(),
  updateReview: vi.fn(),
  submitReview: vi.fn(),
  getReviewPhotos: vi.fn(),
  uploadReviewPhotos: vi.fn(),
  deleteReviewPhoto: vi.fn(),
}));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

const { default: WriteReviewPage } = await import("./page");

const pngFile = (name = "a.png") => new File(["x"], name, { type: "image/png" });
const form = () => document.querySelector("form") as HTMLFormElement;
const submitBtn = () => document.querySelector('button[type="submit"]') as HTMLButtonElement;

beforeEach(() => {
  nav.push.mockReset(); nav.replace.mockReset(); nav.back.mockReset();
  nav.editId = null;
  store.state.user = { id: "me" };
  store.state.initialized = true;
  db.getListing.mockReset().mockResolvedValue({ id: "L1", name: "Test Biz" });
  db.getReview.mockReset();
  db.updateReview.mockReset().mockResolvedValue({ id: "r1" });
  db.submitReview.mockReset().mockResolvedValue({ id: "newR" });
  db.getReviewPhotos.mockReset().mockResolvedValue([]);
  db.uploadReviewPhotos.mockReset().mockResolvedValue(undefined);
  db.deleteReviewPhoto.mockReset().mockResolvedValue(undefined);
  // jsdom has no object-URL APIs; the preview memo needs them once a file is added.
  URL.createObjectURL = vi.fn(() => "blob:mock");
  URL.revokeObjectURL = vi.fn();
});

describe("WriteReviewPage — edit mode", () => {
  it("prefills rating/title/content and loads existing photos", async () => {
    nav.editId = "r1";
    db.getReview.mockResolvedValue({ id: "r1", rating: 4, title: "My title", content: "prefilled body text", review_votes: [{ count: 0 }] });
    db.getReviewPhotos.mockResolvedValue([{ id: "p1", url: "https://sb/x.png" }]);
    render(<WriteReviewPage />);
    await waitFor(() => expect(document.querySelector("#review-content")).toBeTruthy());
    expect((document.querySelector("#review-title") as HTMLInputElement).value).toBe("My title");
    expect((document.querySelector("#review-content") as HTMLTextAreaElement).value).toBe("prefilled body text");
    expect(screen.getByText("4/5")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("review-remove-existing-p1")).toBeInTheDocument());
    expect(db.getReview).toHaveBeenCalledWith("r1");
    expect(db.getReviewPhotos).toHaveBeenCalledWith("r1");
  });

  it("disables submit and shows an error when the review is edit-locked (has votes)", async () => {
    nav.editId = "r1";
    db.getReview.mockResolvedValue({ id: "r1", rating: 5, title: "", content: "x".repeat(20), review_votes: [{ count: 2 }] });
    render(<WriteReviewPage />);
    await waitFor(() => expect(submitBtn()).toBeInTheDocument());
    expect(submitBtn()).toBeDisabled();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("treats a missing review as locked (not-found guard)", async () => {
    nav.editId = "gone";
    db.getReview.mockResolvedValue(null);
    render(<WriteReviewPage />);
    await waitFor(() => expect(submitBtn()).toBeDisabled());
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("submits updateReview, applies the photo diff, and routes to /aktivite", async () => {
    nav.editId = "r1";
    db.getReview.mockResolvedValue({ id: "r1", rating: 4, title: "Old", content: "old body content here", review_votes: [{ count: 0 }] });
    db.getReviewPhotos.mockResolvedValue([{ id: "p1", url: "https://sb/x.png" }]);
    render(<WriteReviewPage />);
    await waitFor(() => expect(screen.getByTestId("review-remove-existing-p1")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("review-remove-existing-p1")); // remove the only existing photo
    fireEvent.change(screen.getByTestId("review-photo-input"), { target: { files: [pngFile()] } }); // add one
    fireEvent.submit(form());

    await waitFor(() => expect(db.updateReview).toHaveBeenCalledWith("r1", expect.objectContaining({ rating: 4, content: "old body content here", title: "Old" })));
    expect(db.deleteReviewPhoto).toHaveBeenCalledWith({ id: "p1", url: "https://sb/x.png" });
    // survivors = 0 after removing p1 → new file appended at startOrder 0
    expect(db.uploadReviewPhotos).toHaveBeenCalledWith("r1", expect.arrayContaining([expect.any(File)]), 0);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/aktivite"));
  });

  it("sends title:null when the title is cleared", async () => {
    nav.editId = "r1";
    db.getReview.mockResolvedValue({ id: "r1", rating: 4, title: "Old", content: "old body content here", review_votes: [{ count: 0 }] });
    render(<WriteReviewPage />);
    await waitFor(() => expect(document.querySelector("#review-title")).toBeTruthy());
    fireEvent.change(document.querySelector("#review-title") as HTMLInputElement, { target: { value: "  " } });
    fireEvent.submit(form());
    await waitFor(() => expect(db.updateReview).toHaveBeenCalledWith("r1", expect.objectContaining({ title: null })));
  });
});

describe("WriteReviewPage — create mode", () => {
  it("submits the review then uploads picked photos and routes to the listing", async () => {
    nav.editId = null;
    render(<WriteReviewPage />);
    await waitFor(() => expect(submitBtn()).toBeInTheDocument());
    // rating via the 4th interactive star (all share the same stubbed aria label → pick by position)
    fireEvent.click(within(screen.getByRole("group")).getAllByRole("button")[3]);
    fireEvent.change(document.querySelector("#review-content") as HTMLTextAreaElement, { target: { value: "a great enough body" } });
    fireEvent.change(screen.getByTestId("review-photo-input"), { target: { files: [pngFile()] } });
    fireEvent.submit(form());

    await waitFor(() => expect(db.submitReview).toHaveBeenCalledWith(expect.objectContaining({ listingId: "L1", rating: 4, content: "a great enough body" })));
    await waitFor(() => expect(db.uploadReviewPhotos).toHaveBeenCalledWith("newR", expect.arrayContaining([expect.any(File)])));
    expect(nav.push).toHaveBeenCalledWith("/isletme/L1");
  });

  it("redirects to /giris when no user is signed in", async () => {
    store.state.user = null;
    render(<WriteReviewPage />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/giris"));
  });
});
