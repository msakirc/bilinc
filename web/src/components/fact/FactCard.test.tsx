import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { FactCard } from "./FactCard";
import type { Fact, FactSource } from "@/lib/types";

// FactCard now embeds a ReportButton on community facts; stub its auth/router deps.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: { user: null }) => unknown) => (sel ? sel({ user: null }) : { user: null }),
}));

const fact = (o: Partial<Fact>): Fact =>
  ({
    id: "f1",
    statement: "Bozuk ürün tespit edildi",
    category: "safety",
    listing_id: "l1",
    listing: { name: "Acme" },
    ...o,
  }) as Fact;

describe("FactCard", () => {
  it("verified: shows the statement, verified badge, helpful count and listing link", () => {
    render(<FactCard fact={fact({ helpful_count: 7 })} variant="verified" />);
    expect(screen.getByText("Bozuk ürün tespit edildi")).toBeInTheDocument();
    expect(screen.getByText(/Doğrulandı/)).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Acme" })).toHaveAttribute("href", "/isletme/l1");
  });

  it("disputed: shows verify/dispute tallies and the true% in the listing link", () => {
    render(<FactCard fact={fact({})} variant="disputed" tally={{ verify: 142, dispute: 81 }} />);
    // votePercents(142, 81).truePct === 64
    expect(screen.getByRole("link", { name: /64% /i })).toBeInTheDocument();
    expect(screen.getByText("142")).toBeInTheDocument();
    expect(screen.getByText("81")).toBeInTheDocument();
  });

  it("renders the official source attribution when the fact carries a source", () => {
    render(<FactCard fact={fact({ source: { source: "tarim:1" } as FactSource })} variant="verified" />);
    expect(screen.getByText(/common:factSource\.label/)).toBeInTheDocument();
  });

  it("offers a report control on a community fact", () => {
    render(<FactCard fact={fact({ id: "f1" })} variant="verified" />);
    expect(screen.getByTestId("report-trigger-fact-f1")).toBeInTheDocument();
  });

  it("hides the report control on an official, source-backed fact", () => {
    render(<FactCard fact={fact({ id: "f1", source: { source: "tarim:1" } as FactSource })} variant="verified" />);
    expect(screen.queryByTestId("report-trigger-fact-f1")).not.toBeInTheDocument();
  });
});
