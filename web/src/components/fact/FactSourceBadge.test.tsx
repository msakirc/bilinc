import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { FactSourceBadge } from "./FactSourceBadge";
import type { FactSource } from "@/lib/types";

const src = (over: Partial<FactSource>): FactSource =>
  ({ source: "tarim:1", ...over }) as FactSource;

describe("FactSourceBadge", () => {
  it("renders the 'Kaynak' label prefix", () => {
    render(<FactSourceBadge source={src({})} />);
    // t() is stubbed to echo the key, so the label key is present.
    expect(screen.getByText(/common:factSource\.label/)).toBeInTheDocument();
  });

  it("links out to the ministry source when source_url is present (new tab, safe rel)", () => {
    render(<FactSourceBadge source={src({ source_url: "https://tarim.gov.tr/x" })} />);
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "https://tarim.gov.tr/x");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("renders no link when there is no source_url (community/plain attribution)", () => {
    render(<FactSourceBadge source={src({ source_url: undefined })} />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
