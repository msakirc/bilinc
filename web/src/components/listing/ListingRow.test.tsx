import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ListingRow } from "./ListingRow";

describe("ListingRow", () => {
  it("links to detail and renders the name + no-reviews line", () => {
    render(<ListingRow id="l1" name="Acme" entity_type="business" total_reviews={0} />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/isletme/l1");
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("home:listing.noReviews")).toBeInTheDocument();
  });

  it("renders the rating and a tağşiş badge when applicable", () => {
    render(
      <ListingRow
        id="l1"
        name="X"
        entity_type="business"
        average_rating={4.5}
        total_reviews={5}
        fact_count={1}
        has_tagsis
      />,
    );
    expect(screen.getByText("4.5")).toBeInTheDocument();
    expect(screen.getByText("home:listing.tagsisBadge")).toBeInTheDocument();
  });
});
