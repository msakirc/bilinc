import { test, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { CompanyRoster } from "@/components/listing/CompanyRoster";

// CompanyRoster is now subsidiaries-only. The parent chain lives in OwnershipLadder
// (rendered in page.tsx above the hero). Props changed: subsidiaries only, no parents.

test("renders subsidiaries with tier chips", () => {
  render(
    <CompanyRoster
      subsidiaries={[
        { id: "c1", name: "Tevo", slug: "tevo", entityType: "brand" },
        { id: "c2", name: "Demirçe Ticaret", slug: "demirce-ticaret", entityType: "business" },
      ]}
    />,
  );
  expect(screen.getByText("Tevo")).toBeInTheDocument();
  expect(screen.getByText("Demirçe Ticaret")).toBeInTheDocument();
  // Each subsidiary gets a TierChip (testid tier-chip-<tier>)
  expect(screen.getByTestId("tier-chip-brand")).toBeInTheDocument();
  expect(screen.getByTestId("tier-chip-business")).toBeInTheDocument();
});

test("hides the section (returns null) when subsidiaries is empty", () => {
  const { container } = render(<CompanyRoster subsidiaries={[]} />);
  expect(screen.queryByTestId("company-roster-subsidiaries")).toBeNull();
  expect(container.firstChild).toBeNull();
});

test("renders subsidiaries but has no parent-chain breadcrumb", () => {
  render(
    <CompanyRoster
      subsidiaries={[{ id: "c1", name: "Tevo", slug: "tevo", entityType: "brand" }]}
    />,
  );
  expect(screen.getByTestId("company-roster-subsidiaries")).toBeInTheDocument();
  // No ancestor breadcrumb links — that's OwnershipLadder's job now
  expect(screen.queryByText(/business:company.parentChain/)).toBeNull();
});

test("orgKind wins over entityType for the tier chip when present", () => {
  // A subsidiary that is a company-graph node (orgKind='company') should show
  // tier-chip-company even if entityType='brand' — mirrors tierOf() priority.
  render(
    <CompanyRoster
      subsidiaries={[
        { id: "co1", name: "Demirçe A.Ş.", slug: "demirce-as", entityType: "brand", orgKind: "company" },
        { id: "h1",  name: "Güç Holding",  slug: "guc-holding", entityType: "brand", orgKind: "holding" },
      ]}
    />,
  );
  // orgKind='company' renders tier-chip-company (not tier-chip-brand)
  expect(screen.getByTestId("tier-chip-company")).toBeInTheDocument();
  // orgKind='holding' renders tier-chip-holding
  expect(screen.getByTestId("tier-chip-holding")).toBeInTheDocument();
  // No stale brand chip from entityType fallback
  expect(screen.queryByTestId("tier-chip-brand")).toBeNull();
});

test("falls back to entityType tier chip when orgKind is absent (GSI4 INCLUDE projection gap)", () => {
  // GSI4-parent does NOT project orgKind — cards arrive without it. tierOf()
  // must degrade to entityType gracefully, not crash or produce 'brand' for everything.
  render(
    <CompanyRoster
      subsidiaries={[
        { id: "biz1", name: "Sepetçi Mağazası", slug: "sepetci-istanbul", entityType: "business" },
      ]}
    />,
  );
  expect(screen.getByTestId("tier-chip-business")).toBeInTheDocument();
});
