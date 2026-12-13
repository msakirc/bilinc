import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { BrandCard } from "./BrandCard";

describe("BrandCard", () => {
  it("links to detail and renders name, product-count badge and rating", () => {
    render(<BrandCard id="b1" name="Acme" product_count={12} average_rating={4.5} total_reviews={3} />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/isletme/b1");
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("home:brand.productCount")).toBeInTheDocument();
    expect(screen.getByText("4.5")).toBeInTheDocument();
  });

  it("shows 0.0 rating for a brand with no reviews", () => {
    render(<BrandCard id="b1" name="Acme" product_count={1} />);
    expect(screen.getByText("0.0")).toBeInTheDocument();
  });
});
