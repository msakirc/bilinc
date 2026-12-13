import { test, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// Admin triage queue for user-submitted "missing listing" suggestions. Approve
// creates the real listing (server-side); reject marks it. Both go through the
// atomic decideSuggestion RPC, and each decision nudges the sidebar badge.

vi.mock("@/lib/database", () => ({
  DatabaseService: {
    getListingSuggestions: vi.fn(),
    decideSuggestion: vi.fn(),
  },
}));

import { DatabaseService } from "@/lib/database";
import { ToastProvider } from "@/components/ui/Toast";
import AdminSuggestionsPage from "@/app/(admin)/yonetim/oneriler/page";

const db = DatabaseService as unknown as {
  getListingSuggestions: ReturnType<typeof vi.fn>;
  decideSuggestion: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  db.getListingSuggestions.mockReset().mockResolvedValue([
    {
      id: "s1", name: "Acme Bakery", entity_type: "business", city_code: "34",
      category_hint: "Bakery", note: "on the corner", status: "pending",
      created_at: "2026-07-01T10:00:00Z", suggester: { username: "alice" }, city: { name: "İstanbul" },
    },
    {
      id: "s2", name: "Globex", entity_type: "brand", city_code: null,
      category_hint: null, note: null, status: "pending",
      created_at: "2026-07-02T10:00:00Z", suggester: { username: "bob" }, city: null,
    },
  ]);
  db.decideSuggestion.mockReset().mockResolvedValue(undefined);
});

function renderPage() {
  return render(<ToastProvider><AdminSuggestionsPage /></ToastProvider>);
}

test("lists pending suggestions with name and submitter", async () => {
  renderPage();
  expect(await screen.findByTestId("admin-suggestion-row-s1")).toBeInTheDocument();
  expect(screen.getByText("Acme Bakery")).toBeInTheDocument();
  expect(screen.getByText("İstanbul")).toBeInTheDocument();
  expect(screen.getByText("alice")).toBeInTheDocument();
});

test("approving creates the listing via decideSuggestion and signals the sidebar", async () => {
  const dispatch = vi.spyOn(window, "dispatchEvent");
  renderPage();
  fireEvent.click(await screen.findByTestId("admin-suggestion-approve-s1"));
  await waitFor(() => expect(db.decideSuggestion).toHaveBeenCalledWith("s1", "approve"));
  expect(await screen.findByTestId("toast-success")).toBeInTheDocument();
  expect(
    dispatch.mock.calls.some(([e]) => (e as Event).type === "bilinc:admin-counts-changed"),
  ).toBe(true);
  dispatch.mockRestore();
});

test("rejecting (after confirm) calls decideSuggestion with reject", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  renderPage();
  fireEvent.click(await screen.findByTestId("admin-suggestion-reject-s1"));
  await waitFor(() => expect(db.decideSuggestion).toHaveBeenCalledWith("s1", "reject"));
  confirm.mockRestore();
});

test("cancelling the reject confirm does not call decideSuggestion", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  renderPage();
  fireEvent.click(await screen.findByTestId("admin-suggestion-reject-s1"));
  // give any (unwanted) async decision a tick to fire
  await new Promise((r) => setTimeout(r, 0));
  expect(db.decideSuggestion).not.toHaveBeenCalled();
  confirm.mockRestore();
});

test("a failed decision surfaces an error toast", async () => {
  db.decideSuggestion.mockRejectedValue(new Error("rls"));
  renderPage();
  fireEvent.click(await screen.findByTestId("admin-suggestion-approve-s1"));
  expect(await screen.findByTestId("toast-error")).toBeInTheDocument();
});

test("the 'all' tab drops the status filter", async () => {
  renderPage();
  await screen.findByTestId("admin-suggestion-row-s1");
  fireEvent.click(screen.getByTestId("admin-filter-all"));
  await waitFor(() =>
    expect(db.getListingSuggestions).toHaveBeenLastCalledWith(50, 0, undefined),
  );
});

test("paging forward requests the next offset on the current tab", async () => {
  db.getListingSuggestions.mockResolvedValue(
    Array.from({ length: 50 }, (_, i) => ({
      id: `s${i}`, name: `n${i}`, entity_type: "business", city_code: "34",
      category_hint: null, note: null, status: "pending",
      created_at: "2026-07-01T10:00:00Z", suggester: { username: "u" }, city: { name: "x" },
    })),
  );
  renderPage();
  await screen.findByTestId("admin-suggestion-row-s0");
  fireEvent.click(screen.getByTestId("admin-page-next"));
  await waitFor(() =>
    expect(db.getListingSuggestions).toHaveBeenLastCalledWith(50, 50, "pending"),
  );
});

test("shows an empty state when there are no suggestions", async () => {
  db.getListingSuggestions.mockResolvedValue([]);
  renderPage();
  expect(await screen.findByTestId("admin-suggestions-empty")).toBeInTheDocument();
});
