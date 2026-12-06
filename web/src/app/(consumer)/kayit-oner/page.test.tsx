import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// The public "suggest a missing listing" form. Auth-gated (RLS pins the row to
// the session user), validated client-side, and maps the server anti-spam codes
// (23505 duplicate / 53400 too-many) to friendly messages.

const router = vi.hoisted(() => ({ replace: vi.fn(), back: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const store = vi.hoisted(() => ({
  state: { user: null as { id: string } | null, initialized: true, initialize: vi.fn() },
}));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const db = vi.hoisted(() => ({ getCities: vi.fn(), submitListingSuggestion: vi.fn() }));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

const { default: SuggestListingPage } = await import("./page");

function fillName(v: string) {
  fireEvent.change(screen.getByTestId("suggest-name"), { target: { value: v } });
}
function pickCity(code: string) {
  fireEvent.change(screen.getByTestId("suggest-city"), { target: { value: code } });
}
function submit(container: HTMLElement) {
  fireEvent.submit(container.querySelector("form")!);
}
const errorText = () => screen.queryByRole("alert")?.textContent ?? "";

beforeEach(() => {
  store.state.user = { id: "u1" };
  store.state.initialized = true;
  router.replace.mockReset();
  router.push.mockReset();
  db.getCities.mockReset().mockResolvedValue([{ code: "34", name: "İstanbul", slug: "istanbul", region: "Marmara" }]);
  db.submitListingSuggestion.mockReset().mockResolvedValue(undefined);
});

describe("SuggestListingPage", () => {
  it("redirects an unauthenticated (initialized) user to /giris", async () => {
    store.state.user = null;
    render(<SuggestListingPage />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/giris"));
    expect(db.submitListingSuggestion).not.toHaveBeenCalled();
  });

  it("rejects a too-short name without submitting", async () => {
    const { container } = render(<SuggestListingPage />);
    await screen.findByTestId("suggest-name");
    fillName("A");
    submit(container);
    expect(errorText()).toContain("suggest:validation.nameTooShort");
    expect(db.submitListingSuggestion).not.toHaveBeenCalled();
  });

  it("requires a city for a business", async () => {
    const { container } = render(<SuggestListingPage />);
    await screen.findByTestId("suggest-name");
    fillName("Acme Bakery");
    submit(container); // city still empty (business is the default type)
    expect(errorText()).toContain("suggest:validation.cityRequired");
    expect(db.submitListingSuggestion).not.toHaveBeenCalled();
  });

  it("submits the mapped payload then shows the success screen", async () => {
    const { container } = render(<SuggestListingPage />);
    await screen.findByTestId("suggest-name");
    fillName("Acme Bakery");
    await waitFor(() => expect(screen.getByTestId("suggest-city")).toBeInTheDocument());
    pickCity("34");
    submit(container);
    await waitFor(() =>
      expect(db.submitListingSuggestion).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Acme Bakery", entityType: "business", cityCode: "34" }),
      ),
    );
    expect(await screen.findByText("suggest:success.title")).toBeInTheDocument();
  });

  it("maps a duplicate (23505) error to the duplicate message", async () => {
    db.submitListingSuggestion.mockRejectedValue({ code: "23505" });
    const { container } = render(<SuggestListingPage />);
    await screen.findByTestId("suggest-name");
    fillName("Acme Bakery");
    pickCity("34");
    submit(container);
    await waitFor(() => expect(errorText()).toContain("suggest:error.duplicate"));
  });

  it("maps a too-many (53400) error to the tooMany message", async () => {
    db.submitListingSuggestion.mockRejectedValue({ code: "53400" });
    const { container } = render(<SuggestListingPage />);
    await screen.findByTestId("suggest-name");
    fillName("Acme Bakery");
    pickCity("34");
    submit(container);
    await waitFor(() => expect(errorText()).toContain("suggest:error.tooMany"));
  });
});
