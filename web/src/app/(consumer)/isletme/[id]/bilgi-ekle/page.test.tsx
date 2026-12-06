import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

// Page wiring for the report-fact screen: edit-mode prefill, edit-lock disable,
// router targets, the reputation gate (create only), and no truth-guarantee/gate
// on edit. DB + navigation mocked; setup-dom stubs react-i18next (t echoes keys),
// so assertions target roles/values/ids/keys, not translated copy.

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), editId: null as string | null }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "L1" }),
  useRouter: () => ({ push: nav.push, replace: nav.replace, back: nav.back }),
  useSearchParams: () => ({ get: (k: string) => (k === "factId" ? nav.editId : null) }),
}));

const store = vi.hoisted(() => ({
  state: {
    user: { id: "me", reputation_score: 150 } as { id: string; reputation_score?: number } | null,
    initialized: true,
    initialize: vi.fn(),
  },
}));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const db = vi.hoisted(() => ({
  getListing: vi.fn(),
  getFact: vi.fn(),
  updateFact: vi.fn(),
  submitFact: vi.fn(),
}));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

const { default: ReportFactPage } = await import("./page");

const form = () => document.querySelector("form") as HTMLFormElement;
const submitBtn = () => document.querySelector('button[type="submit"]') as HTMLButtonElement;

// Default fetch mock: no ancestors (picker hidden). Tests that need ancestors override it.
const fetchNoAncestors = () =>
  Promise.resolve({ ok: true, json: async () => ({ node: null, ancestors: [] }) } as Response);

beforeEach(() => {
  nav.push.mockReset(); nav.replace.mockReset(); nav.back.mockReset();
  nav.editId = null;
  store.state.user = { id: "me", reputation_score: 150 };
  store.state.initialized = true;
  db.getListing.mockReset().mockResolvedValue({ id: "L1", name: "Test Biz" });
  db.getFact.mockReset();
  db.updateFact.mockReset().mockResolvedValue({ id: "f1" });
  db.submitFact.mockReset().mockResolvedValue({ id: "newF" });
  global.fetch = vi.fn().mockImplementation(fetchNoAncestors);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ReportFactPage — edit mode", () => {
  it("prefills statement/category/evidence and hides the truth-guarantee checkbox", async () => {
    nav.editId = "f1";
    db.getFact.mockResolvedValue({ id: "f1", statement: "This is a valid statement.", category: "health", evidence_url: "https://e.co/p", verification_status: "pending", fact_checks: [{ count: 0 }], fact_votes: [{ count: 0 }] });
    render(<ReportFactPage />);
    await waitFor(() => expect(document.querySelector("#fact-statement")).toBeTruthy());
    expect((document.querySelector("#fact-statement") as HTMLTextAreaElement).value).toBe("This is a valid statement.");
    expect((document.querySelector("#fact-category") as HTMLSelectElement).value).toBe("health");
    expect((document.querySelector("#fact-evidence") as HTMLInputElement).value).toBe("https://e.co/p");
    // truth-guarantee is create-only
    expect(document.querySelector('input[type="checkbox"]')).toBeNull();
    expect(db.getFact).toHaveBeenCalledWith("f1");
  });

  it("disables submit and shows an error when the fact is edit-locked (non-pending)", async () => {
    nav.editId = "f1";
    db.getFact.mockResolvedValue({ id: "f1", statement: "This is a valid statement.", category: "health", verification_status: "verified", fact_checks: [{ count: 0 }], fact_votes: [{ count: 0 }] });
    render(<ReportFactPage />);
    await waitFor(() => expect(submitBtn()).toBeInTheDocument());
    expect(submitBtn()).toBeDisabled();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("submits updateFact with trimmed values and routes to /aktivite", async () => {
    nav.editId = "f1";
    db.getFact.mockResolvedValue({ id: "f1", statement: "This is a valid statement.", category: "health", evidence_url: "https://e.co/p", verification_status: "pending", fact_checks: [{ count: 0 }], fact_votes: [{ count: 0 }] });
    render(<ReportFactPage />);
    await waitFor(() => expect(submitBtn()).toBeInTheDocument());
    fireEvent.submit(form());
    await waitFor(() => expect(db.updateFact).toHaveBeenCalledWith("f1", { statement: "This is a valid statement.", category: "health", evidenceUrl: "https://e.co/p" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/aktivite"));
  });
});

describe("ReportFactPage — create mode", () => {
  it("shows the reputation gate (no form) for a low-rep user", async () => {
    nav.editId = null;
    store.state.user = { id: "me", reputation_score: 10 };
    render(<ReportFactPage />);
    await waitFor(() => expect(screen.getByText("fact:lowReputation.title")).toBeInTheDocument());
    expect(submitBtn()).toBeNull();
  });

  it("submits submitFact and routes to the listing for a high-rep user", async () => {
    nav.editId = null;
    store.state.user = { id: "me", reputation_score: 150 };
    render(<ReportFactPage />);
    await waitFor(() => expect(submitBtn()).toBeInTheDocument());
    fireEvent.change(document.querySelector("#fact-category") as HTMLSelectElement, { target: { value: "safety" } });
    fireEvent.change(document.querySelector("#fact-statement") as HTMLTextAreaElement, { target: { value: "A sufficiently long factual statement." } });
    fireEvent.click(document.querySelector('input[type="checkbox"]') as HTMLInputElement); // truth guarantee
    fireEvent.submit(form());
    await waitFor(() => expect(db.submitFact).toHaveBeenCalledWith(expect.objectContaining({ listingId: "L1", category: "safety", truthGuarantee: true })));
    expect(nav.push).toHaveBeenCalledWith("/isletme/L1");
  });
});

describe("ReportFactPage — tier picker", () => {
  const ancestorsPayload = {
    node: { listingId: "L1", name: "Tevo", orgKind: "brand" },
    ancestors: [{ listingId: "A1", name: "Demirçe", orgKind: "company" }],
  };

  function setupWithAncestors() {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ancestorsPayload,
    } as unknown as Response);
    store.state.user = { id: "me", reputation_score: 150 };
    nav.editId = null;
  }

  it("hides the picker when there are no ancestors", async () => {
    // fetch is already mocked to return node: null in beforeEach
    render(<ReportFactPage />);
    await waitFor(() => expect(submitBtn()).toBeInTheDocument());
    expect(screen.queryByTestId("tier-picker")).toBeNull();
  });

  it("shows the picker with current node and ancestor when ancestors exist, with TierChips", async () => {
    setupWithAncestors();
    render(<ReportFactPage />);
    await waitFor(() => expect(screen.getByTestId("tier-picker")).toBeInTheDocument());
    expect(screen.getByTestId("tier-option-L1")).toBeInTheDocument();
    expect(screen.getByTestId("tier-option-A1")).toBeInTheDocument();
    // TierChip renders for each option: brand (current node L1) + company (ancestor A1)
    expect(screen.getByTestId("tier-chip-brand")).toBeInTheDocument();
    expect(screen.getByTestId("tier-chip-company")).toBeInTheDocument();
  });

  it("defaults to the current node and submits against it", async () => {
    setupWithAncestors();
    render(<ReportFactPage />);
    await waitFor(() => expect(screen.getByTestId("tier-picker")).toBeInTheDocument());
    // current node radio is checked by default
    expect((screen.getByTestId("tier-option-L1") as HTMLInputElement).checked).toBe(true);
    fireEvent.change(document.querySelector("#fact-category") as HTMLSelectElement, { target: { value: "safety" } });
    fireEvent.change(document.querySelector("#fact-statement") as HTMLTextAreaElement, { target: { value: "A sufficiently long factual statement." } });
    fireEvent.click(document.querySelector('input[type="checkbox"]') as HTMLInputElement);
    fireEvent.submit(form());
    await waitFor(() =>
      expect(db.submitFact).toHaveBeenCalledWith(expect.objectContaining({ listingId: "L1" })),
    );
  });

  it("selecting an ancestor submits against the ancestor's id", async () => {
    setupWithAncestors();
    render(<ReportFactPage />);
    await waitFor(() => expect(screen.getByTestId("tier-option-A1")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("tier-option-A1"));
    fireEvent.change(document.querySelector("#fact-category") as HTMLSelectElement, { target: { value: "safety" } });
    fireEvent.change(document.querySelector("#fact-statement") as HTMLTextAreaElement, { target: { value: "A sufficiently long factual statement." } });
    fireEvent.click(document.querySelector('input[type="checkbox"]') as HTMLInputElement);
    fireEvent.submit(form());
    await waitFor(() =>
      expect(db.submitFact).toHaveBeenCalledWith(expect.objectContaining({ listingId: "A1" })),
    );
  });

  it("hides the picker in edit mode even when ancestors exist", async () => {
    setupWithAncestors();
    nav.editId = "f1";
    db.getFact.mockResolvedValue({
      id: "f1", statement: "This is a valid statement.", category: "health",
      verification_status: "pending", fact_checks: [{ count: 0 }], fact_votes: [{ count: 0 }],
    });
    render(<ReportFactPage />);
    await waitFor(() => expect(submitBtn()).toBeInTheDocument());
    expect(screen.queryByTestId("tier-picker")).toBeNull();
  });
});
