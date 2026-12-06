import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { OwnershipLadder } from "./OwnershipLadder";
import type { LadderNode } from "./OwnershipLadder";

// next/link is mocked to a plain <a> in setup-dom.ts.
// useTranslation t() returns the i18n key as-is.

const NODES: LadderNode[] = [
  { key: "holding-1", name: "Güç Holding", tier: "holding", href: "/isletme/holding-1" },
  { key: "company-1", name: "Demirçe A.Ş.", tier: "company", href: "/isletme/company-1" },
  { key: "brand-1", name: "Tevo", tier: "brand", isCurrent: true },
];

describe("OwnershipLadder", () => {
  it("renders with testid ownership-ladder", () => {
    render(<OwnershipLadder nodes={NODES} />);
    expect(screen.getByTestId("ownership-ladder")).toBeInTheDocument();
  });

  it("renders each node with its correct testid", () => {
    render(<OwnershipLadder nodes={NODES} />);
    expect(screen.getByTestId("ladder-node-holding-1")).toBeInTheDocument();
    expect(screen.getByTestId("ladder-node-company-1")).toBeInTheDocument();
    expect(screen.getByTestId("ladder-node-brand-1")).toBeInTheDocument();
  });

  it("renders nodes with names visible", () => {
    render(<OwnershipLadder nodes={NODES} />);
    expect(screen.getByText("Güç Holding")).toBeInTheDocument();
    expect(screen.getByText("Demirçe A.Ş.")).toBeInTheDocument();
    expect(screen.getByText("Tevo")).toBeInTheDocument();
  });

  it("renders href nodes as links (anchor tags)", () => {
    render(<OwnershipLadder nodes={NODES} />);
    const holdingNode = screen.getByTestId("ladder-node-holding-1");
    const link = holdingNode.querySelector("a");
    expect(link).not.toBeNull();
    expect(link?.getAttribute("href")).toBe("/isletme/holding-1");
  });

  it("renders isCurrent node as plain text (no link)", () => {
    render(<OwnershipLadder nodes={NODES} />);
    const currentNode = screen.getByTestId("ladder-node-brand-1");
    expect(currentNode.querySelector("a")).toBeNull();
  });

  it("renders nodes without href and without isCurrent as plain text too", () => {
    const noHrefNodes: LadderNode[] = [
      { key: "x", name: "SomeBrand", tier: "brand" },
    ];
    render(<OwnershipLadder nodes={noHrefNodes} />);
    const node = screen.getByTestId("ladder-node-x");
    expect(node.querySelector("a")).toBeNull();
  });

  it("renders separators between nodes (chevron svgs), count = nodes - 1", () => {
    render(<OwnershipLadder nodes={NODES} />);
    // Separators are svg elements with aria-hidden
    const ladder = screen.getByTestId("ownership-ladder");
    const separators = ladder.querySelectorAll("svg[aria-hidden='true']");
    // Each tier chip also contains an svg icon — we only count the chevron separators
    // which are siblings of the node spans, not inside them.
    // Instead, count the separator wrappers with data-testid="ladder-sep"
    const seps = ladder.querySelectorAll("[data-testid='ladder-sep']");
    expect(seps).toHaveLength(NODES.length - 1);
  });

  it("self-hides (returns null) when nodes array is empty", () => {
    const { container } = render(<OwnershipLadder nodes={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders a single node without separator", () => {
    render(
      <OwnershipLadder
        nodes={[{ key: "single", name: "Solo Brand", tier: "brand", isCurrent: true }]}
      />,
    );
    const ladder = screen.getByTestId("ownership-ladder");
    expect(ladder.querySelectorAll("[data-testid='ladder-sep']")).toHaveLength(0);
  });
});
