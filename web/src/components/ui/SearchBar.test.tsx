import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// Isolate SearchBar from the real suggestion fetch — feed items directly.
const sugg = vi.hoisted(() => ({
  items: [] as { id: string; name: string; subtitle?: string }[],
  loading: false,
  reset: vi.fn(),
}));
vi.mock("@/hooks/useSuggestions", () => ({
  useSuggestions: () => ({ items: sugg.items, loading: sugg.loading, reset: sugg.reset }),
}));

const { SearchBar } = await import("./SearchBar");

const combobox = () => screen.getByRole("combobox");
const searchBtn = () => screen.getByRole("button", { name: "actions.search" });

beforeEach(() => {
  sugg.items = [];
  sugg.loading = false;
  sugg.reset.mockReset();
});

describe("SearchBar", () => {
  it("fires onSearch (debounced) as the user types", async () => {
    const onSearch = vi.fn();
    render(<SearchBar onSearch={onSearch} debounceMs={10} />);
    fireEvent.change(combobox(), { target: { value: "cafe" } });
    await waitFor(() => expect(onSearch).toHaveBeenCalledWith("cafe"));
  });

  it("submits immediately on the search button, skipping the debounce, and resets suggestions", () => {
    const onSearch = vi.fn();
    render(<SearchBar onSearch={onSearch} debounceMs={5000} />);
    fireEvent.change(combobox(), { target: { value: "x" } });
    fireEvent.click(searchBtn());
    expect(onSearch).toHaveBeenCalledWith("x");
    expect(sugg.reset).toHaveBeenCalled();
  });

  it("clears the field via the clear button", () => {
    render(<SearchBar onSearch={vi.fn()} debounceMs={5000} />);
    fireEvent.change(combobox(), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "actions.clear" }));
    expect(combobox()).toHaveValue("");
    expect(sugg.reset).toHaveBeenCalled();
  });

  it("exposes suggestions as a combobox listbox on focus", () => {
    sugg.items = [{ id: "1", name: "Acme", subtitle: "Cafe" }];
    render(<SearchBar onSearch={vi.fn()} debounceMs={5000} />);
    fireEvent.focus(combobox());
    expect(combobox()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("option", { name: /Acme/ })).toBeInTheDocument();
  });

  it("picks a suggestion on click", () => {
    sugg.items = [{ id: "42", name: "Acme" }];
    const onSuggestionClick = vi.fn();
    render(<SearchBar onSearch={vi.fn()} onSuggestionClick={onSuggestionClick} debounceMs={5000} />);
    fireEvent.focus(combobox());
    fireEvent.click(screen.getByRole("button", { name: /Acme/ }));
    expect(onSuggestionClick).toHaveBeenCalledWith("42");
  });

  it("navigates options with ArrowDown + Enter", () => {
    sugg.items = [{ id: "1", name: "Acme" }, { id: "2", name: "Beta" }];
    const onSuggestionClick = vi.fn();
    render(<SearchBar onSearch={vi.fn()} onSuggestionClick={onSuggestionClick} debounceMs={5000} />);
    fireEvent.focus(combobox());
    fireEvent.keyDown(combobox(), { key: "ArrowDown" });
    fireEvent.keyDown(combobox(), { key: "Enter" });
    expect(onSuggestionClick).toHaveBeenCalledWith("1");
  });

  it("closes the list on Escape", () => {
    sugg.items = [{ id: "1", name: "Acme" }];
    render(<SearchBar onSearch={vi.fn()} debounceMs={5000} />);
    fireEvent.focus(combobox());
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(combobox(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
