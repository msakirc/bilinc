import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { RatingDistribution } from "./RatingDistribution";
import type { ListingStats } from "@/lib/types";

const stats = (o: Partial<ListingStats>): ListingStats =>
  ({ total_reviews: 0, rating_5: 0, rating_4: 0, rating_3: 0, rating_2: 0, rating_1: 0, ...o }) as ListingStats;

describe("RatingDistribution", () => {
  it("sizes each bar to its share of the total (rows ordered 5→1)", () => {
    const { container } = render(
      <RatingDistribution stats={stats({ total_reviews: 10, rating_5: 5, rating_1: 5 })} />,
    );
    const fills = container.querySelectorAll("div[style*='width']");
    expect(fills).toHaveLength(5);
    expect(fills[0]).toHaveStyle({ width: "50%" }); // 5-star
    expect(fills[1]).toHaveStyle({ width: "0%" }); // 4-star
    expect(fills[4]).toHaveStyle({ width: "50%" }); // 1-star
  });

  it("avoids divide-by-zero with no reviews (all bars empty)", () => {
    const { container } = render(<RatingDistribution stats={stats({})} />);
    container
      .querySelectorAll("div[style*='width']")
      .forEach((b) => expect(b).toHaveStyle({ width: "0%" }));
  });
});
