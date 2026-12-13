import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { Review } from "@/lib/types";

// Content from a blocked author must disappear from the review list (client-side
// filter fed by getBlockedUserIds).
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const store = vi.hoisted(() => ({ state: { user: { id: "me" } as { id: string } | null } }));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const db = vi.hoisted(() => ({ getBlockedUserIds: vi.fn() }));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));
vi.mock("@/i18n/format", () => ({ useFormat: () => ({ formatRelativeDate: () => "now" }) }));

const { ListingReviews } = await import("./ListingReviews");

const review = (o: Partial<Review>): Review =>
  ({
    id: "r1",
    rating: 4,
    content: "body",
    created_at: "2026-06-20T10:00:00Z",
    helpful_count: 0,
    user_id: "good",
    user: { username: "okuser", reputation_score: 0, credibility_level: "new" },
    ...o,
  }) as Review;

beforeEach(() => {
  store.state.user = { id: "me" };
  db.getBlockedUserIds.mockReset().mockResolvedValue(["bad"]);
});

describe("ListingReviews block filtering", () => {
  it("hides reviews authored by a blocked user", async () => {
    render(
      <ListingReviews
        reviews={[
          review({ id: "r1", content: "kept review", user_id: "good" }),
          review({ id: "r2", content: "blocked review", user_id: "bad" }),
        ]}
      />,
    );
    expect(screen.getByText("kept review")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("blocked review")).not.toBeInTheDocument());
  });
});

describe("ListingReviews photos", () => {
  it("renders active review-photo thumbnails, each linking to the full image", async () => {
    render(
      <ListingReviews
        reviews={[
          review({
            id: "r1",
            content: "with photo",
            user_id: "good",
            review_photos: [
              { id: "p1", url: "https://sb.co/a.webp" },
              { id: "p2", url: "https://sb.co/b.webp" },
            ],
          }),
        ]}
      />,
    );
    const strip = await screen.findByTestId("review-photos-r1");
    const links = strip.querySelectorAll("a");
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", "https://sb.co/a.webp");
    expect(links[0]).toHaveAttribute("target", "_blank");
    expect(strip.querySelector("img")).toHaveAttribute("src", "https://sb.co/a.webp");
  });

  it("renders no photo strip when the review has no photos", async () => {
    render(<ListingReviews reviews={[review({ id: "r9", content: "no photo", user_id: "good" })]} />);
    expect(await screen.findByText("no photo")).toBeInTheDocument();
    expect(screen.queryByTestId("review-photos-r9")).not.toBeInTheDocument();
  });
});
