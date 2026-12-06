import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PhotoAttribution } from "./PhotoAttribution";

describe("PhotoAttribution", () => {
  it("renders nothing when there is no attribution (user/owner photo)", () => {
    const { container } = render(<PhotoAttribution attribution={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing for an empty string", () => {
    const { container } = render(<PhotoAttribution attribution="   " />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the author and links the license deed and the source page", () => {
    render(
      <PhotoAttribution attribution="Ali Veli, CC BY-SA 4.0 — Panoramax (https://p.x/pic/1)" />,
    );
    expect(screen.getByText(/Ali Veli/)).toBeInTheDocument();

    const license = screen.getByRole("link", { name: /CC BY-SA 4.0/ });
    expect(license).toHaveAttribute(
      "href",
      "https://creativecommons.org/licenses/by-sa/4.0/",
    );

    const source = screen.getByRole("link", { name: /Panoramax/ });
    expect(source).toHaveAttribute("href", "https://p.x/pic/1");
  });

  it("opens external credit links in a new tab with rel=noopener", () => {
    render(
      <PhotoAttribution attribution="Ali Veli, CC BY-SA 4.0 — Panoramax (https://p.x/pic/1)" />,
    );
    const license = screen.getByRole("link", { name: /CC BY-SA 4.0/ });
    expect(license).toHaveAttribute("target", "_blank");
    expect(license).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("falls back to the raw credit text (no links) when unparseable", () => {
    render(<PhotoAttribution attribution="© Some Source, all rights reserved" />);
    expect(screen.getByText(/© Some Source, all rights reserved/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
