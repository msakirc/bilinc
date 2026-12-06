import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ThemeToggle } from "./ThemeToggle";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  // jsdom has no matchMedia — default to "light preference".
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ThemeToggle", () => {
  it("toggles the <html> dark class and persists the choice", () => {
    render(<ThemeToggle />);
    const btn = screen.getByRole("button");
    expect(document.documentElement).not.toHaveClass("dark");

    fireEvent.click(btn);
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("bilinc_theme")).toBe("dark");

    fireEvent.click(btn);
    expect(document.documentElement).not.toHaveClass("dark");
    expect(localStorage.getItem("bilinc_theme")).toBe("light");
  });

  it("initializes from a saved dark preference", () => {
    localStorage.setItem("bilinc_theme", "dark");
    render(<ThemeToggle />);
    expect(document.documentElement).toHaveClass("dark");
  });

  it("follows the OS preference when nothing is saved", () => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    render(<ThemeToggle />);
    expect(document.documentElement).toHaveClass("dark");
  });
});
