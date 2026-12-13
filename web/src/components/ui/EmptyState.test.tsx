import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("falls back to the default no-results title", () => {
    render(<EmptyState />);
    expect(screen.getByRole("heading")).toHaveTextContent("empty.noResults");
  });

  it("renders a custom title and subtitle", () => {
    render(<EmptyState title="Sonuç yok" subtitle="Aramanı değiştir" />);
    expect(screen.getByRole("heading", { name: "Sonuç yok" })).toBeInTheDocument();
    expect(screen.getByText("Aramanı değiştir")).toBeInTheDocument();
  });

  it("omits the subtitle when none is given", () => {
    const { container } = render(<EmptyState title="Sonuç yok" />);
    expect(container.querySelector("p")).toBeNull();
  });
});
