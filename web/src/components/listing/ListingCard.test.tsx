import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ListingCard } from "./ListingCard";

describe("ListingCard", () => {
  it("links to the listing detail and shows the name", () => {
    render(<ListingCard id="l1" name="Acme Cafe" entity_type="business" total_reviews={0} />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/isletme/l1");
    expect(screen.getByText("Acme Cafe")).toBeInTheDocument();
  });

  it("shows the muted no-reviews line for a fresh (0-review) listing", () => {
    render(<ListingCard id="l1" name="X" entity_type="business" total_reviews={0} />);
    expect(screen.getByText("home:listing.noReviews")).toBeInTheDocument();
    expect(screen.queryByText("business:reviewCount")).toBeNull();
  });

  it("shows the rating and review count when reviews exist", () => {
    render(<ListingCard id="l1" name="X" entity_type="business" average_rating={4.5} total_reviews={8} />);
    expect(screen.getByText("4.5")).toBeInTheDocument();
    expect(screen.getByText("business:reviewCount")).toBeInTheDocument();
  });

  it("renders a 'district, city' locality line when both are present", () => {
    render(
      <ListingCard id="l1" name="X" entity_type="business" district_name="Kadıköy" city_name="İstanbul" total_reviews={0} />,
    );
    expect(screen.getByText("Kadıköy, İstanbul")).toBeInTheDocument();
  });

  it("flags tağşiş facts distinctly from ordinary facts", () => {
    const { rerender } = render(
      <ListingCard id="l1" name="X" entity_type="business" total_reviews={0} fact_count={3} has_tagsis />,
    );
    expect(screen.getByText("home:listing.tagsisBadge")).toBeInTheDocument();
    rerender(<ListingCard id="l1" name="X" entity_type="business" total_reviews={0} fact_count={3} />);
    expect(screen.getByText("home:listing.factBadge")).toBeInTheDocument();
  });

  it("does not render a fact badge when fact_count is 0/absent", () => {
    render(<ListingCard id="l1" name="X" entity_type="business" total_reviews={0} fact_count={0} />);
    expect(screen.queryByText("home:listing.factBadge")).toBeNull();
    expect(screen.queryByText("home:listing.tagsisBadge")).toBeNull();
  });
});
