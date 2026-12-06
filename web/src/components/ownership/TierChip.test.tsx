import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { TierChip } from "./TierChip";

// useTranslation mock returns key as-is (from setup-dom.ts), so we assert on
// testids and structure rather than translated text.

describe("TierChip", () => {
  it("renders with correct testid for each tier", () => {
    const tiers = ["holding", "company", "brand", "product", "business", "work"] as const;
    for (const tier of tiers) {
      const { unmount } = render(<TierChip tier={tier} />);
      expect(screen.getByTestId(`tier-chip-${tier}`)).toBeInTheDocument();
      unmount();
    }
  });

  it("renders without a name by default", () => {
    render(<TierChip tier="brand" />);
    expect(screen.getByTestId("tier-chip-brand")).toBeInTheDocument();
    // no separator present
    expect(screen.queryByText("·")).not.toBeInTheDocument();
  });

  it("renders the name when provided, separated by a dot", () => {
    render(<TierChip tier="company" name="Güç Holding A.Ş." />);
    expect(screen.getByTestId("tier-chip-company")).toBeInTheDocument();
    expect(screen.getByText("Güç Holding A.Ş.")).toBeInTheDocument();
    expect(screen.getByText("·")).toBeInTheDocument();
  });

  it("renders with size sm by default (no error)", () => {
    render(<TierChip tier="holding" />);
    expect(screen.getByTestId("tier-chip-holding")).toBeInTheDocument();
  });

  it("renders with size md without error", () => {
    render(<TierChip tier="product" size="md" />);
    expect(screen.getByTestId("tier-chip-product")).toBeInTheDocument();
  });
});
