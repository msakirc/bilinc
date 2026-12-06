import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const getSearchSuggestions = vi.fn();
vi.mock("@/lib/database", () => ({ DatabaseService: { getSearchSuggestions } }));

const { useSuggestions } = await import("./useSuggestions");

beforeEach(() => {
  getSearchSuggestions.mockReset();
});

describe("useSuggestions", () => {
  it("ignores queries shorter than 2 chars (no fetch, no items)", async () => {
    const { result } = renderHook(() => useSuggestions("a", { debounceMs: 10 }));
    await new Promise((r) => setTimeout(r, 40));
    expect(getSearchSuggestions).not.toHaveBeenCalled();
    expect(result.current.items).toEqual([]);
  });

  it("fetches after the debounce and maps rows to {id,name,subtitle}", async () => {
    getSearchSuggestions.mockResolvedValue([
      { id: "1", name: "Acme", entity_type: "business", category_name: "Cafe" },
    ]);
    const { result } = renderHook(() => useSuggestions("acme", { debounceMs: 10, limit: 6 }));
    await waitFor(() => expect(getSearchSuggestions).toHaveBeenCalledWith("acme", 6));
    await waitFor(() =>
      expect(result.current.items).toEqual([{ id: "1", name: "Acme", subtitle: "Cafe" }]),
    );
  });

  it("falls back to the localized entity type when there is no category", async () => {
    getSearchSuggestions.mockResolvedValue([{ id: "1", name: "A", entity_type: "brand" }]);
    const { result } = renderHook(() => useSuggestions("acme", { debounceMs: 10 }));
    await waitFor(() => expect(result.current.items[0]?.subtitle).toBe("brand"));
  });

  it("debounces rapid typing into a single fetch for the final query", async () => {
    getSearchSuggestions.mockResolvedValue([]);
    // Debounce comfortably longer than the synchronous rerenders below, so only
    // the final query's timer survives even under heavy parallel test load.
    const { rerender } = renderHook(({ q }) => useSuggestions(q, { debounceMs: 120 }), {
      initialProps: { q: "ac" },
    });
    rerender({ q: "acm" });
    rerender({ q: "acme" });
    await waitFor(() => expect(getSearchSuggestions).toHaveBeenCalledTimes(1));
    expect(getSearchSuggestions).toHaveBeenCalledWith("acme", 6);
  });

  it("reset() clears the current items", async () => {
    getSearchSuggestions.mockResolvedValue([{ id: "1", name: "A", entity_type: "business" }]);
    const { result } = renderHook(() => useSuggestions("acme", { debounceMs: 10 }));
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    act(() => result.current.reset());
    expect(result.current.items).toEqual([]);
  });
});
