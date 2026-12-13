import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AlertCard } from "./AlertCard";
import type { Fact, FactSource } from "@/lib/types";

// AlertCard now embeds a ReportButton on community facts; stub its auth/router deps.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: { user: null }) => unknown) => (sel ? sel({ user: null }) : { user: null }),
}));

const fact = (o: Partial<Fact>): Fact =>
  ({ id: "f1", statement: "Geri çağırma", category: "safety", listing_id: "l1", listing: { name: "Acme" }, ...o }) as Fact;

describe("AlertCard", () => {
  it("renders the statement and links to the listing", () => {
    render(<AlertCard fact={fact({})} />);
    expect(screen.getByText("Geri çağırma")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Acme" })).toHaveAttribute("href", "/isletme/l1");
  });

  it("shows the ongoing marker only when ongoing", () => {
    const { rerender } = render(<AlertCard fact={fact({})} />);
    expect(screen.queryByText(/home:safetyAlerts\.ongoing/)).toBeNull();
    rerender(<AlertCard fact={fact({})} ongoing />);
    expect(screen.getByText(/home:safetyAlerts\.ongoing/)).toBeInTheDocument();
  });

  it("labels a source-less fact as community (NOT official) and offers a report control", () => {
    render(<AlertCard fact={fact({ source: undefined })} />);
    expect(screen.getByText("home:safetyAlerts.community")).toBeInTheDocument();
    // It must NOT claim official government data for community UGC.
    expect(screen.queryByText("home:tagsis.officialData")).toBeNull();
    expect(screen.getByTestId("report-trigger-fact-f1")).toBeInTheDocument();
  });

  it("shows the source badge and no report control for an official source-backed fact", () => {
    render(<AlertCard fact={fact({ source: { source: "titck:1" } as FactSource })} />);
    expect(screen.getByText(/common:factSource\.label/)).toBeInTheDocument();
    expect(screen.queryByTestId("report-trigger-fact-f1")).not.toBeInTheDocument();
  });
});
