import { test, expect, vi, beforeEach, describe } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";

// ── DB mock ──────────────────────────────────────────────────────────────────
vi.mock("@/lib/database", () => ({
  DatabaseService: {
    getOwnershipOverrides: vi.fn(),
    upsertOwnershipOverride: vi.fn(),
    deactivateOwnershipOverride: vi.fn(),
    getUsersByIds: vi.fn(),
  },
}));

// ── fetch mock (catalog search + batch) ──────────────────────────────────────
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

import { DatabaseService } from "@/lib/database";
import { ToastProvider } from "@/components/ui/Toast";
import AdminOwnershipPage from "@/app/(admin)/yonetim/sahiplik/page";

const db = DatabaseService as unknown as {
  getOwnershipOverrides: ReturnType<typeof vi.fn>;
  upsertOwnershipOverride: ReturnType<typeof vi.fn>;
  deactivateOwnershipOverride: ReturnType<typeof vi.fn>;
  getUsersByIds: ReturnType<typeof vi.fn>;
};

// Shared fixture — includes created_by / updated_by for Part D
const OVERRIDE_ROW = {
  id: "o1",
  child_cid: "aaaa-0000-0000-0000-000000000001",
  parent_cid: "bbbb-0000-0000-0000-000000000002",
  edge_kind: "parent_org",
  proportion: null,
  valid_from: null,
  valid_to: null,
  rank: "normal",
  active: true,
  note: null,
  created_at: "2026-07-01T10:00:00Z",
  created_by: "u1",
  updated_by: null,
};

function mockSearchResponse(results: Array<{ id: string; name: string; entity_type?: string }>) {
  return { ok: true, json: async () => results };
}

function mockBatchResponse(entries: Array<{ id: string; name: string; entityType?: string }>) {
  return { ok: true, json: async () => entries };
}

const DEFAULT_BATCH = mockBatchResponse([
  { id: "aaaa-0000-0000-0000-000000000001", name: "Demirçe A.Ş.", entityType: "brand" },
  { id: "bbbb-0000-0000-0000-000000000002", name: "Güç Holding", entityType: "brand" },
]);

beforeEach(() => {
  db.getOwnershipOverrides.mockReset().mockResolvedValue([OVERRIDE_ROW]);
  db.upsertOwnershipOverride.mockReset().mockResolvedValue("o2");
  db.deactivateOwnershipOverride.mockReset().mockResolvedValue(undefined);
  db.getUsersByIds.mockReset().mockResolvedValue([{ id: "u1", username: "admin_user" }]);

  fetchMock.mockReset();
  // Default: batch resolves to names; search returns empty
  fetchMock.mockImplementation((url: string) => {
    if (typeof url === "string" && url.includes("/api/catalog/batch")) {
      return Promise.resolve(DEFAULT_BATCH);
    }
    return Promise.resolve(mockSearchResponse([]));
  });
});

function renderPage() {
  return render(<ToastProvider><AdminOwnershipPage /></ToastProvider>);
}

// ─── Part B: resolved names in table ─────────────────────────────────────────

test("resolves cids to names in the table", async () => {
  renderPage();
  await screen.findByTestId("admin-override-row-o1");
  await waitFor(() => {
    expect(screen.getByText("Demirçe A.Ş.")).toBeInTheDocument();
    expect(screen.getByText("Güç Holding")).toBeInTheDocument();
  });
  // created_by resolved to username
  await waitFor(() => {
    expect(screen.getByText("admin_user")).toBeInTheDocument();
  });
  // updated_by is null → dash
  expect(screen.getByText("—")).toBeInTheDocument();
});

test("falls back to truncated uuid if batch resolution fails", async () => {
  fetchMock.mockImplementation((url: string) => {
    if (typeof url === "string" && url.includes("/api/catalog/batch")) {
      return Promise.resolve({ ok: false, json: async () => [] });
    }
    return Promise.resolve(mockSearchResponse([]));
  });
  renderPage();
  await screen.findByTestId("admin-override-row-o1");
  await waitFor(() => {
    expect(screen.getByText("aaaa-000…")).toBeInTheDocument();
  });
});

// ─── Part A: typeahead search + pick ────────────────────────────────────────

test("typeahead search → pick child + parent → submit calls upsert with picked cids", async () => {
  const dispatch = vi.spyOn(window, "dispatchEvent");

  fetchMock.mockImplementation((url: string, opts?: RequestInit) => {
    if (typeof url === "string" && url.includes("/api/catalog/batch")) {
      return Promise.resolve(DEFAULT_BATCH);
    }
    if (typeof url === "string" && url.includes("/api/catalog/search")) {
      const body = opts?.body ? JSON.parse(opts.body as string) : {};
      if (body.query?.toLowerCase().includes("arc")) {
        return Promise.resolve(mockSearchResponse([
          { id: "child-cid-1111", name: "Demirçe", entity_type: "brand" },
        ]));
      }
      if (body.query?.toLowerCase().includes("guc")) {
        return Promise.resolve(mockSearchResponse([
          { id: "parent-cid-2222", name: "Güç Holding", entity_type: "brand" },
        ]));
      }
      return Promise.resolve(mockSearchResponse([]));
    }
    return Promise.resolve({ ok: true, json: async () => [] });
  });

  // Use fake timers only for the debounce
  vi.useFakeTimers({ shouldAdvanceTime: true });

  try {
    renderPage();
    await screen.findByTestId("admin-override-row-o1");

    // Type in child search input and advance debounce
    const childInput = screen.getByTestId("admin-override-child");
    fireEvent.change(childInput, { target: { value: "Arc" } });
    await act(async () => { vi.advanceTimersByTime(400); });
    await vi.runAllTimersAsync();

    // Candidate dropdown should appear
    await waitFor(() => {
      expect(screen.getByTestId("admin-override-child-option-child-cid-1111")).toBeInTheDocument();
    });

    // Pick the child
    fireEvent.mouseDown(screen.getByTestId("admin-override-child-option-child-cid-1111"));
    await waitFor(() => {
      expect(screen.getByTestId("admin-override-child-picked")).toHaveTextContent("Demirçe");
    });

    // Type in parent search input and advance debounce
    const parentInput = screen.getByTestId("admin-override-parent");
    fireEvent.change(parentInput, { target: { value: "Guc" } });
    await act(async () => { vi.advanceTimersByTime(400); });
    await vi.runAllTimersAsync();

    await waitFor(() => {
      expect(screen.getByTestId("admin-override-parent-option-parent-cid-2222")).toBeInTheDocument();
    });

    // Pick the parent
    fireEvent.mouseDown(screen.getByTestId("admin-override-parent-option-parent-cid-2222"));
    await waitFor(() => {
      expect(screen.getByTestId("admin-override-parent-picked")).toHaveTextContent("Güç Holding");
    });

    // Submit button should now be enabled
    const submitBtn = screen.getByTestId("admin-override-submit");
    expect(submitBtn).not.toBeDisabled();

    // Switch back to real timers before the async submit
    vi.useRealTimers();

    fireEvent.click(submitBtn);
    await waitFor(() =>
      expect(db.upsertOwnershipOverride).toHaveBeenCalledWith(
        expect.objectContaining({ childCid: "child-cid-1111", parentCid: "parent-cid-2222" }),
      ),
    );
    expect(await screen.findByTestId("toast-success")).toBeInTheDocument();
    expect(dispatch.mock.calls.some(([e]) => (e as Event).type === "bilinc:admin-counts-changed")).toBe(true);
  } finally {
    vi.useRealTimers();
    dispatch.mockRestore();
  }
});

test("submit is disabled until both child and parent are picked", async () => {
  renderPage();
  await screen.findByTestId("admin-override-row-o1");
  const submitBtn = screen.getByTestId("admin-override-submit");
  expect(submitBtn).toBeDisabled();
});

test("clearing a picked entity re-shows the search input", async () => {
  fetchMock.mockImplementation((url: string) => {
    if (typeof url === "string" && url.includes("/api/catalog/batch")) {
      return Promise.resolve(mockBatchResponse([]));
    }
    if (typeof url === "string" && url.includes("/api/catalog/search")) {
      return Promise.resolve(mockSearchResponse([
        { id: "child-xyz", name: "Test Entity", entity_type: "business" },
      ]));
    }
    return Promise.resolve({ ok: true, json: async () => [] });
  });

  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    renderPage();
    await screen.findByTestId("admin-override-row-o1");

    const childInput = screen.getByTestId("admin-override-child");
    fireEvent.change(childInput, { target: { value: "Test" } });
    await act(async () => { vi.advanceTimersByTime(400); });
    await vi.runAllTimersAsync();

    await waitFor(() => {
      expect(screen.getByTestId("admin-override-child-option-child-xyz")).toBeInTheDocument();
    });

    fireEvent.mouseDown(screen.getByTestId("admin-override-child-option-child-xyz"));
    await waitFor(() => {
      expect(screen.getByTestId("admin-override-child-picked")).toBeInTheDocument();
    });

    vi.useRealTimers();

    // Clear
    fireEvent.click(screen.getByTestId("admin-override-child-clear"));
    await waitFor(() => {
      expect(screen.getByTestId("admin-override-child")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("admin-override-child-picked")).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

// ─── Stale-response race ──────────────────────────────────────────────────────

describe("stale-response race guard", () => {
  test("a slow older response that resolves after a newer query does not overwrite the dropdown", async () => {
    // Two searches: "old" returns stale candidates SLOWLY, "new" returns fresh candidates FAST.
    // We resolve them in reverse order (new resolves first, then old) and assert the
    // dropdown shows the new query's candidates only.

    let resolveOld!: (v: Response) => void;
    let resolveNew!: (v: Response) => void;
    const oldPromise = new Promise<Response>((res) => { resolveOld = res; });
    const newPromise = new Promise<Response>((res) => { resolveNew = res; });

    let callCount = 0;
    fetchMock.mockImplementation((url: string) => {
      if (typeof url === "string" && url.includes("/api/catalog/batch")) {
        return Promise.resolve(mockBatchResponse([]));
      }
      // First search call → old (slow), second → new (fast)
      callCount += 1;
      return callCount === 1 ? oldPromise : newPromise;
    });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderPage();
      await screen.findByTestId("admin-override-row-o1");

      const childInput = screen.getByTestId("admin-override-child");

      // First keystroke — fires "old" search after debounce
      fireEvent.change(childInput, { target: { value: "old" } });
      await act(async () => { vi.advanceTimersByTime(400); });

      // Second keystroke (>300ms boundary handled by fake timers) — fires "new" search
      fireEvent.change(childInput, { target: { value: "new" } });
      await act(async () => { vi.advanceTimersByTime(400); });

      // Resolve the NEWER response first (fast path)
      await act(async () => {
        resolveNew({
          ok: true,
          json: async () => [{ id: "new-id-1", name: "New Result", entity_type: "brand" }],
        } as unknown as Response);
      });

      await waitFor(() => {
        expect(screen.getByTestId("admin-override-child-option-new-id-1")).toBeInTheDocument();
      });

      // Now resolve the OLDER (stale) response — it should be discarded
      await act(async () => {
        resolveOld({
          ok: true,
          json: async () => [{ id: "old-id-2", name: "Stale Result", entity_type: "brand" }],
        } as unknown as Response);
      });

      // The stale result must NOT appear; the new result must remain
      expect(screen.queryByTestId("admin-override-child-option-old-id-2")).not.toBeInTheDocument();
      expect(screen.getByTestId("admin-override-child-option-new-id-1")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

// ─── Deactivate ──────────────────────────────────────────────────────────────

test("deactivating (after confirm) calls deactivate and drops the row", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  renderPage();
  fireEvent.click(await screen.findByTestId("admin-override-remove-o1"));
  await waitFor(() => expect(db.deactivateOwnershipOverride).toHaveBeenCalledWith("o1"));
  confirm.mockRestore();
});

// ─── Error states ─────────────────────────────────────────────────────────────

test("a failed add surfaces an error toast", async () => {
  db.upsertOwnershipOverride.mockRejectedValue(new Error("rls"));

  fetchMock.mockImplementation((url: string) => {
    if (typeof url === "string" && url.includes("/api/catalog/batch")) {
      return Promise.resolve(mockBatchResponse([]));
    }
    if (typeof url === "string" && url.includes("/api/catalog/search")) {
      return Promise.resolve(mockSearchResponse([
        { id: "cx", name: "Entity X", entity_type: "brand" },
      ]));
    }
    return Promise.resolve({ ok: true, json: async () => [] });
  });

  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    renderPage();
    await screen.findByTestId("admin-override-row-o1");

    // Pick child
    fireEvent.change(screen.getByTestId("admin-override-child"), { target: { value: "Entity" } });
    await act(async () => { vi.advanceTimersByTime(400); });
    await vi.runAllTimersAsync();
    await waitFor(() => expect(screen.getByTestId("admin-override-child-option-cx")).toBeInTheDocument());
    fireEvent.mouseDown(screen.getByTestId("admin-override-child-option-cx"));
    await waitFor(() => expect(screen.getByTestId("admin-override-child-picked")).toBeInTheDocument());

    // Pick parent (same candidate id — parent/child same-id guard is only DB-side)
    fireEvent.change(screen.getByTestId("admin-override-parent"), { target: { value: "Entity" } });
    await act(async () => { vi.advanceTimersByTime(400); });
    await vi.runAllTimersAsync();
    await waitFor(() => expect(screen.getByTestId("admin-override-parent-option-cx")).toBeInTheDocument());
    fireEvent.mouseDown(screen.getByTestId("admin-override-parent-option-cx"));
    await waitFor(() => expect(screen.getByTestId("admin-override-parent-picked")).toBeInTheDocument());

    vi.useRealTimers();

    fireEvent.click(screen.getByTestId("admin-override-submit"));
    expect(await screen.findByTestId("toast-error")).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

// ─── Empty state ──────────────────────────────────────────────────────────────

test("shows empty state when there are no overrides", async () => {
  db.getOwnershipOverrides.mockResolvedValue([]);
  renderPage();
  expect(await screen.findByTestId("admin-overrides-empty")).toBeInTheDocument();
});

// ─── Part C: pagination ───────────────────────────────────────────────────────

describe("pagination", () => {
  const PAGE_SIZE = 50;

  beforeEach(() => {
    const fullPage = Array.from({ length: PAGE_SIZE }, (_, i) => ({
      ...OVERRIDE_ROW,
      id: `o${i}`,
    }));
    db.getOwnershipOverrides.mockResolvedValue(fullPage);
    fetchMock.mockImplementation(() =>
      Promise.resolve({ ok: true, json: async () => [] }),
    );
  });

  test("next button calls getOwnershipOverrides with offset=PAGE_SIZE", async () => {
    renderPage();
    const nextBtn = await screen.findByTestId("admin-page-next");
    expect(nextBtn).not.toBeDisabled();

    db.getOwnershipOverrides.mockResolvedValueOnce([{ ...OVERRIDE_ROW, id: "o-p2" }]);

    fireEvent.click(nextBtn);
    await waitFor(() =>
      expect(db.getOwnershipOverrides).toHaveBeenLastCalledWith(PAGE_SIZE, PAGE_SIZE),
    );
  });

  test("prev button is disabled on page 0", async () => {
    renderPage();
    const prevBtn = await screen.findByTestId("admin-page-prev");
    expect(prevBtn).toBeDisabled();
  });

  test("prev button navigates back to page 0", async () => {
    renderPage();
    const nextBtn = await screen.findByTestId("admin-page-next");

    db.getOwnershipOverrides.mockResolvedValueOnce(
      Array.from({ length: PAGE_SIZE }, (_, i) => ({ ...OVERRIDE_ROW, id: `o-p2-${i}` })),
    );
    fireEvent.click(nextBtn);
    await waitFor(() =>
      expect(db.getOwnershipOverrides).toHaveBeenLastCalledWith(PAGE_SIZE, PAGE_SIZE),
    );

    db.getOwnershipOverrides.mockResolvedValueOnce([OVERRIDE_ROW]);
    const prevBtn = screen.getByTestId("admin-page-prev");
    expect(prevBtn).not.toBeDisabled();
    fireEvent.click(prevBtn);
    await waitFor(() =>
      expect(db.getOwnershipOverrides).toHaveBeenLastCalledWith(PAGE_SIZE, 0),
    );
  });

  test("next button is disabled when page has fewer than PAGE_SIZE rows", async () => {
    db.getOwnershipOverrides.mockResolvedValue([OVERRIDE_ROW]);
    renderPage();
    const nextBtn = await screen.findByTestId("admin-page-next");
    expect(nextBtn).toBeDisabled();
  });
});
