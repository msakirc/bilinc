import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Footer } from "./Footer";
import { LEGAL_URLS } from "@/lib/legal";

describe("Footer", () => {
  it("links to the core explore + company routes", () => {
    render(<Footer />);
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(expect.arrayContaining(["/", "/ara", "/panel", "/giris", "/kayit"]));
  });

  it("links to the real legal documents (privacy/terms/kvkk/attributions)", () => {
    render(<Footer />);
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(
      expect.arrayContaining([
        LEGAL_URLS.privacy,
        LEGAL_URLS.terms,
        LEGAL_URLS.kvkk,
        LEGAL_URLS.attributions,
        LEGAL_URLS.noticeAndTakedown,
      ]),
    );
    expect(screen.getByRole("link", { name: "KVKK" })).toBeInTheDocument();
  });
});
