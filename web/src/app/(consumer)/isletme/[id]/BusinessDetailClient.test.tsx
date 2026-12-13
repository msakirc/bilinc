import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";
import type { Fact, ListingStats } from "@/lib/types";

// Focused tests for the facts section-header count in BusinessDetailClient.
// The header previously used stats.total_facts (own-only), which underreported
// when ancestor (cascaded) facts were also rendered. The fix: prefer
// facts.length + ancestorFacts.length when either list is non-empty, and fall
// back to stats.total_facts only when both are empty (loading/initial state).
//
// Additional fix: the header count and empty-state decision now reflect the
// post-block-filter visible list (same predicate as ListingFacts) so that
// a blocked author's fact is excluded from both the count and the card list.

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "L1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: { user: null }) => unknown) => (sel ? sel({ user: null }) : { user: null }),
}));
vi.mock("@/lib/database", () => ({ DatabaseService: {} }));
vi.mock("@/i18n/format", () => ({ useFormat: () => ({ formatRelativeDate: () => "now" }) }));
vi.mock("@/lib/listingPhotos", () => ({
  pickHeroPhoto: () => null,
  heroView: () => ({ url: null, attribution: null, reportId: null, canFallback: false }),
}));

// Default: no blocked users (empty Set). Individual tests override blockedSet to
// test blocking behaviour. The mock covers both BlockedUsersProvider and useBlockedUsers.
let blockedSet = new Set<string>();
vi.mock("@/hooks/useBlockedUsers", () => ({
  BlockedUsersProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useBlockedUsers: () => ({ blocked: blockedSet, block: vi.fn() }),
}));

const { default: BusinessDetailClient } = await import("./BusinessDetailClient");

const minListing = {
  id: "L1", name: "Test İşletme", entity_type: "business" as const,
  average_rating: 4.0, total_reviews: 2, is_claimed: false,
  created_at: "2026-01-01", updated_at: "2026-01-01",
};

const makeFact = (id: string, userId = "u1"): Fact =>
  ({
    id, listing_id: "L1", user_id: userId, statement: `Fact ${id}`,
    category: "safety", verification_status: "verified",
    helpful_count: 0, is_flagged: false,
    created_at: "2026-01-01", updated_at: "2026-01-01",
  }) as Fact;

const makeAncestorFact = (id: string, userId = "u1"): Fact =>
  ({
    ...makeFact(id, userId),
    listing_id: "parent-id",
    sourceTier: "company",
    sourceName: "Demirçe",
  }) as Fact;

const stats: ListingStats = {
  total_facts: 2,
  total_reviews: 1,
  average_rating: 4.0,
  verified_facts: 1,
  disputed_facts: 0,
  total_photos: 0,
  rating_1: 0,
  rating_2: 0,
  rating_3: 0,
  rating_4: 1,
  rating_5: 0,
};

beforeEach(() => {
  // Reset to empty block set before each test so tests are independent.
  blockedSet = new Set<string>();
});

describe("BusinessDetailClient — facts section-header count", () => {
  it("shows own facts count from stats when no facts lists are seeded (loading state)", () => {
    render(
      <BusinessDetailClient
        initialListing={minListing as never}
        initialStats={stats}
        initialFacts={[]}
        initialAncestorFacts={[]}
      />,
    );
    // Empty lists → fall back to stats.total_facts
    expect(screen.getByText(/business:sections\.factsCount \(2\)/)).toBeInTheDocument();
  });

  it("shows combined count (own + ancestor) when ancestor facts are present", () => {
    render(
      <BusinessDetailClient
        initialListing={minListing as never}
        initialStats={stats}
        initialFacts={[makeFact("f1"), makeFact("f2")]}
        initialAncestorFacts={[makeAncestorFact("a1")]}
      />,
    );
    // 2 own + 1 ancestor = 3, not stats.total_facts (2)
    expect(screen.getByText(/business:sections\.factsCount \(3\)/)).toBeInTheDocument();
  });

  it("shows own-only count (from list, not stats) when there are no ancestor facts", () => {
    render(
      <BusinessDetailClient
        initialListing={minListing as never}
        initialStats={stats}
        initialFacts={[makeFact("f1"), makeFact("f2")]}
        initialAncestorFacts={[]}
      />,
    );
    // 2 own + 0 ancestor = 2 — matches stats.total_facts but derived from list
    expect(screen.getByText(/business:sections\.factsCount \(2\)/)).toBeInTheDocument();
  });

  it("shows just the header label with no count when there are no stats and no facts", () => {
    render(
      <BusinessDetailClient
        initialListing={minListing as never}
        initialStats={null}
        initialFacts={[]}
        initialAncestorFacts={[]}
      />,
    );
    // No stats, no lists → no parenthetical count
    expect(screen.getByText("business:sections.factsCount")).toBeInTheDocument();
    expect(screen.queryByText(/\(\d/)).toBeNull();
  });
});

describe("BusinessDetailClient — blocked-author filtering in facts header", () => {
  it("excludes a blocked author's fact from the header count", () => {
    // u2 is blocked; f2 belongs to u2 — count should be 1, not 2
    blockedSet = new Set(["u2"]);
    render(
      <BusinessDetailClient
        initialListing={minListing as never}
        initialStats={stats}
        initialFacts={[makeFact("f1", "u1"), makeFact("f2", "u2")]}
        initialAncestorFacts={[]}
      />,
    );
    expect(screen.getByText(/business:sections\.factsCount \(1\)/)).toBeInTheDocument();
  });

  it("shows empty-state and count 0 when ALL facts belong to blocked authors", () => {
    // Both facts are authored by u1, which is blocked — EmptyState should appear
    blockedSet = new Set(["u1"]);
    render(
      <BusinessDetailClient
        initialListing={minListing as never}
        initialStats={stats}
        initialFacts={[makeFact("f1", "u1"), makeFact("f2", "u1")]}
        initialAncestorFacts={[]}
      />,
    );
    // Header shows (0) — all visible facts are filtered out
    expect(screen.getByText(/business:sections\.factsCount \(0\)/)).toBeInTheDocument();
    // Empty state message is present (no cards rendered)
    expect(screen.getByText("business:empty.noFacts")).toBeInTheDocument();
  });

  it("excludes blocked-author ancestor facts from count", () => {
    // f1 (u1) visible, a1 (u2) ancestor blocked → count = 1
    blockedSet = new Set(["u2"]);
    render(
      <BusinessDetailClient
        initialListing={minListing as never}
        initialStats={stats}
        initialFacts={[makeFact("f1", "u1")]}
        initialAncestorFacts={[makeAncestorFact("a1", "u2")]}
      />,
    );
    // 1 visible own + 0 visible ancestor = 1
    expect(screen.getByText(/business:sections\.factsCount \(1\)/)).toBeInTheDocument();
  });
});
