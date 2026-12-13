import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

// Home page — focused on the "Popular Businesses" (trending) rail wiring:
// it consumes DatabaseService.getTrendingListings, renders the cards, and
// self-hides when the RPC/catalog returns nothing (fresh catalog). t() returns
// raw keys in the test env, so we assert on the `home:sections.*` key.

const router = vi.hoisted(() => ({ replace: vi.fn(), back: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));

// Mock every DatabaseService method the home page touches; tests override
// getTrendingListings per case.
const db = vi.hoisted(() => ({
  getSafetyAlerts: vi.fn(),
  getPopularBrands: vi.fn(),
  getTrendingListings: vi.fn(),
  getRecentVerifiedFacts: vi.fn(),
  getDisputedFacts: vi.fn(),
  getFactCheckTallies: vi.fn(),
  getListingsFactCounts: vi.fn(),
  searchNearby: vi.fn(),
}));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

const { default: HomePage } = await import("./page");

const HEADING = "home:sections.popularBusinesses";

beforeEach(() => {
  vi.clearAllMocks();
  db.getSafetyAlerts.mockResolvedValue([]);
  db.getPopularBrands.mockResolvedValue([]);
  db.getTrendingListings.mockResolvedValue([]);
  db.getRecentVerifiedFacts.mockResolvedValue([]);
  db.getDisputedFacts.mockResolvedValue([]);
  db.getFactCheckTallies.mockResolvedValue({});
  db.getListingsFactCounts.mockResolvedValue([]);
  db.searchNearby.mockResolvedValue([]);
});

describe("HomePage — trending rail", () => {
  it("fetches trending and renders the ranked businesses", async () => {
    db.getTrendingListings.mockResolvedValue([
      { id: "b1", slug: "trend-cafe", name: "Trend Cafe", entity_type: "business", average_rating: 4.5, total_reviews: 12 },
      { id: "b2", slug: "hot-spot", name: "Hot Spot", entity_type: "business", average_rating: 4.1, total_reviews: 8 },
    ]);

    render(<HomePage />);

    expect(db.getTrendingListings).toHaveBeenCalledWith(6);
    await waitFor(() => expect(screen.getByText("Trend Cafe")).toBeInTheDocument());
    expect(screen.getByText("Hot Spot")).toBeInTheDocument();
    // The section heading is shown once the rail has data.
    expect(screen.getAllByText(HEADING).length).toBeGreaterThan(0);
  });

  it("self-hides the rail when trending is empty (fresh catalog)", async () => {
    db.getTrendingListings.mockResolvedValue([]);

    render(<HomePage />);

    // During the initial load the skeleton branch shows the heading; once the
    // empty result resolves the whole section unmounts. Wait for that.
    await waitFor(() => expect(screen.queryByText(HEADING)).not.toBeInTheDocument());
  });
});
