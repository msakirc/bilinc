import { describe, it, expect } from "vitest";
import { parseAttribution, licenseUrl } from "./attribution";

// The canonical strings below are exactly what Handoff A's
// panoramax_discovery.build_attribution emits: "<author>, <label> — Panoramax
// (<image page url>)" with labels from panoramax_images._LICENSE_LABELS
// ("CC-BY-SA 4.0" — hyphenated — / "Licence Ouverte / Etalab 2.0").

describe("licenseUrl", () => {
  it("maps A's hyphenated CC-BY-SA label to its deed URL", () => {
    expect(licenseUrl("CC-BY-SA 4.0")).toBe(
      "https://creativecommons.org/licenses/by-sa/4.0/",
    );
  });

  it("maps A's CC-BY label to its deed URL", () => {
    expect(licenseUrl("CC-BY 4.0")).toBe("https://creativecommons.org/licenses/by/4.0/");
  });

  it("also accepts the spaced 'CC BY-SA' spelling", () => {
    expect(licenseUrl("CC BY-SA 2.0")).toBe(
      "https://creativecommons.org/licenses/by-sa/2.0/",
    );
  });

  it("maps A's multi-word Etalab label to the licence page", () => {
    expect(licenseUrl("Licence Ouverte / Etalab 2.0")).toBe(
      "https://www.etalab.gouv.fr/licence-ouverte-open-licence",
    );
  });

  it("returns null for an unrecognized license", () => {
    expect(licenseUrl("all rights reserved")).toBeNull();
  });
});

describe("parseAttribution", () => {
  it("returns null for empty/undefined input", () => {
    expect(parseAttribution(undefined)).toBeNull();
    expect(parseAttribution(null)).toBeNull();
    expect(parseAttribution("   ")).toBeNull();
  });

  it("parses A's canonical panoramax credit into author/license/source", () => {
    const p = parseAttribution(
      "geovelo, CC-BY-SA 4.0 — Panoramax (https://api.panoramax.xyz/#focus=pic&pic=a)",
    );
    expect(p).not.toBeNull();
    expect(p!.author).toBe("geovelo");
    expect(p!.license).toEqual({
      label: "CC-BY-SA 4.0",
      url: "https://creativecommons.org/licenses/by-sa/4.0/",
    });
    expect(p!.source).toEqual({
      label: "Panoramax",
      url: "https://api.panoramax.xyz/#focus=pic&pic=a",
    });
  });

  it("keeps A's multi-word Etalab label (mapped) with the default author", () => {
    const p = parseAttribution(
      "Panoramax contributors, Licence Ouverte / Etalab 2.0 — Panoramax (https://x.example/p/1)",
    );
    expect(p!.author).toBe("Panoramax contributors");
    expect(p!.license).toEqual({
      label: "Licence Ouverte / Etalab 2.0",
      url: "https://www.etalab.gouv.fr/licence-ouverte-open-licence",
    });
    expect(p!.source).toEqual({ label: "Panoramax", url: "https://x.example/p/1" });
  });

  it("does NOT split a comma'd string that isn't the contract shape (no dash)", () => {
    const p = parseAttribution("© Some Source, all rights reserved");
    expect(p!.author).toBe("© Some Source, all rights reserved");
    expect(p!.license).toBeNull();
    expect(p!.source).toBeNull();
  });

  it("falls back to author-only for a bare credit", () => {
    const p = parseAttribution("© OpenStreetMap contributors");
    expect(p!.author).toBe("© OpenStreetMap contributors");
    expect(p!.license).toBeNull();
    expect(p!.source).toBeNull();
  });

  it("handles a source with no URL (bare label after the dash)", () => {
    const p = parseAttribution("Jane Doe, CC-BY 4.0 — Wikimedia Commons");
    expect(p!.author).toBe("Jane Doe");
    expect(p!.license!.label).toBe("CC-BY 4.0");
    expect(p!.source).toEqual({ label: "Wikimedia Commons", url: null });
  });

  it("always preserves the raw string for legal fallback", () => {
    const raw = "geovelo, CC-BY-SA 4.0 — Panoramax (https://p.x/1)";
    expect(parseAttribution(raw)!.raw).toBe(raw);
  });

  it("splits on the RIGHTMOST dash so a spaced dash in the author survives", () => {
    const p = parseAttribution("Jean - Pierre, CC-BY-SA 4.0 — Panoramax (https://p.x/1)");
    expect(p!.author).toBe("Jean - Pierre");
    expect(p!.license!.label).toBe("CC-BY-SA 4.0");
    expect(p!.source).toEqual({ label: "Panoramax", url: "https://p.x/1" });
  });

  it("captures a source URL that contains parentheses", () => {
    const p = parseAttribution("geovelo, CC-BY-SA 4.0 — Panoramax (https://p.x/pic(2))");
    expect(p!.source).toEqual({ label: "Panoramax", url: "https://p.x/pic(2)" });
  });
});
