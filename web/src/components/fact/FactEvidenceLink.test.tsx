import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { FactEvidenceLink } from "./FactEvidenceLink";

describe("FactEvidenceLink", () => {
  it("renders a hardened new-tab link for an https url", () => {
    render(<FactEvidenceLink url="https://example.com/proof" />);
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "https://example.com/proof");
    expect(link).toHaveAttribute("target", "_blank");
    const rel = link.getAttribute("rel") ?? "";
    expect(rel).toContain("noopener");
    expect(rel).toContain("noreferrer");
    expect(rel).toContain("nofollow");
  });

  it("accepts http as well as https", () => {
    render(<FactEvidenceLink url="http://example.com" />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "http://example.com");
  });

  it("renders nothing when no url is provided", () => {
    const { container } = render(<FactEvidenceLink url={null} />);
    expect(container).toBeEmptyDOMElement();
    render(<FactEvidenceLink url="" />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("refuses a non-http(s) scheme (defence-in-depth vs javascript:/data:)", () => {
    render(<FactEvidenceLink url="javascript:alert(1)" />);
    expect(screen.queryByRole("link")).toBeNull();
    render(<FactEvidenceLink url="data:text/html,<script>1</script>" />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
