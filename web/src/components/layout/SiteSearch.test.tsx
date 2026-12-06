import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const sugg = vi.hoisted(() => ({
  items: [] as { id: string; name: string; subtitle?: string }[],
  loading: false,
  reset: vi.fn(),
}));
vi.mock("@/hooks/useSuggestions", () => ({
  useSuggestions: () => ({ items: sugg.items, loading: sugg.loading, reset: sugg.reset }),
}));

const { SiteSearch } = await import("./SiteSearch");

const combobox = () => screen.getByRole("combobox");
const searchBtn = () => screen.getByRole("button", { name: "nav.search" });

beforeEach(() => {
  push.mockReset();
  sugg.items = [];
  sugg.loading = false;
  sugg.reset.mockReset();
});

describe("SiteSearch", () => {
  it("navigates to /ara with the encoded query on submit", () => {
    render(<SiteSearch />);
    fireEvent.change(combobox(), { target: { value: "kara biber" } });
    fireEvent.click(searchBtn());
    expect(push).toHaveBeenCalledWith("/ara?q=kara%20biber");
  });

  it("navigates to bare /ara when the query is empty", () => {
    render(<SiteSearch />);
    fireEvent.click(searchBtn());
    expect(push).toHaveBeenCalledWith("/ara");
  });

  it("navigates to the listing and fires onNavigate when a suggestion is clicked", () => {
    sugg.items = [{ id: "42", name: "Acme" }];
    const onNavigate = vi.fn();
    render(<SiteSearch onNavigate={onNavigate} />);
    fireEvent.focus(combobox());
    fireEvent.click(screen.getByRole("button", { name: /Acme/ }));
    expect(push).toHaveBeenCalledWith("/isletme/42");
    expect(onNavigate).toHaveBeenCalled();
  });

  it("opens the suggestion listbox and supports ArrowDown + Enter", () => {
    sugg.items = [{ id: "1", name: "Acme" }, { id: "2", name: "Beta" }];
    render(<SiteSearch />);
    fireEvent.focus(combobox());
    expect(combobox()).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(combobox(), { key: "ArrowDown" });
    fireEvent.keyDown(combobox(), { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/isletme/1");
  });

  it("closes the list on Escape", () => {
    sugg.items = [{ id: "1", name: "Acme" }];
    render(<SiteSearch />);
    fireEvent.focus(combobox());
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(combobox(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
