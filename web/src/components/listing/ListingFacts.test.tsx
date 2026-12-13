import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Fact, FactSource } from "@/lib/types";

// Report controls belong on community UGC only. Official, source-backed facts
// (ministry tağşiş/recall data) must NOT expose a "report" affordance, on every
// surface that renders them — here, the business-detail fact list.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: { user: null }) => unknown) => (sel ? sel({ user: null }) : { user: null }),
}));
vi.mock("@/lib/database", () => ({ DatabaseService: {} }));
vi.mock("@/i18n/format", () => ({ useFormat: () => ({ formatRelativeDate: () => "now" }) }));

const { ListingFacts } = await import("./ListingFacts");

const fact = (o: Partial<Fact>): Fact =>
  ({
    id: "f1",
    statement: "İddia",
    category: "safety",
    verification_status: "verified",
    created_at: "2026-06-20T10:00:00Z",
    helpful_count: 0,
    user_id: "u2",
    ...o,
  }) as Fact;

describe("ListingFacts report gating", () => {
  it("offers a report control on a community fact", () => {
    render(<ListingFacts facts={[fact({})]} />);
    expect(screen.getByTestId("report-trigger-fact-f1")).toBeInTheDocument();
  });

  it("hides the report control on an official source-backed fact", () => {
    render(<ListingFacts facts={[fact({ source: { source: "tarim:1" } as FactSource })]} />);
    expect(screen.queryByTestId("report-trigger-fact-f1")).not.toBeInTheDocument();
  });
});

describe("ListingFacts tier chip", () => {
  it("renders a TierChip for an ancestor (cascaded) fact, none for own facts", () => {
    render(
      <ListingFacts
        facts={[
          { id: "own", listing_id: "child", user_id: "u1", statement: "own fact", category: "quality", verification_status: "verified", helpful_count: 0, is_flagged: false, created_at: "2026-01-01", updated_at: "2026-01-01" },
          { id: "anc", listing_id: "demirce", user_id: "u2", statement: "labor fact", category: "labor", verification_status: "verified", helpful_count: 0, is_flagged: false, created_at: "2026-01-01", updated_at: "2026-01-01", sourceTier: "company", sourceName: "Demirçe" },
        ] as never}
      />,
    );
    // The ancestor fact renders a TierChip with testid tier-chip-company
    expect(screen.getByTestId("tier-chip-company")).toBeInTheDocument();
    // The chip also renders the sourceName
    expect(screen.getByText(/Demirçe/)).toBeInTheDocument();
    // Own fact has no tier chip — only one chip total
    expect(screen.getAllByTestId(/^tier-chip-/)).toHaveLength(1);
  });
});
