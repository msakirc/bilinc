import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { CategoryTile } from "./CategoryTile";

describe("CategoryTile", () => {
  it("links to the category page and renders the name", () => {
    render(<CategoryTile slug="kafe" name="Kafe" icon="coffee" />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/kategori/kafe");
    expect(screen.getByText("Kafe")).toBeInTheDocument();
  });

  it("shows the count label only when count > 0 and a label is provided", () => {
    const { rerender } = render(<CategoryTile slug="x" name="X" icon="i" count={0} countLabel="0 yer" />);
    expect(screen.queryByText("0 yer")).toBeNull();

    rerender(<CategoryTile slug="x" name="X" icon="i" count={5} countLabel="5 yer" />);
    expect(screen.getByText("5 yer")).toBeInTheDocument();

    rerender(<CategoryTile slug="x" name="X" icon="i" count={5} />);
    expect(screen.queryByText("5 yer")).toBeNull();
  });
});
