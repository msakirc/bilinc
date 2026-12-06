import { describe, it, expect } from "vitest";
import { factSourceKey } from "./sourceLabel";
import common from "../../i18n/locales/tr/common.json";

const factSource = common.factSource as Record<string, string>;

describe("factSourceKey", () => {
  it("returns null for user-reported facts (no source row)", () => {
    expect(factSourceKey(null)).toBeNull();
    expect(factSourceKey(undefined)).toBeNull();
    expect(factSourceKey("")).toBeNull();
  });

  it("maps each ministry scraper id family to its institution key", () => {
    expect(factSourceKey("tarim:liste1")).toBe("tarim");
    expect(factSourceKey("gubis")).toBe("gubis");
    expect(factSourceKey("titck:113")).toBe("titck");
    expect(factSourceKey("eu_safety_gate")).toBe("eu");
  });

  it("recognises the EU source by the safety_gate marker even without an 'eu' prefix", () => {
    expect(factSourceKey("rapex_safety_gate")).toBe("eu");
  });

  it("is case-insensitive (scraper ids are not normalised upstream)", () => {
    expect(factSourceKey("TARIM:Liste2")).toBe("tarim");
    expect(factSourceKey("TITCK")).toBe("titck");
  });

  it("falls back to 'other' for an unrecognised official source", () => {
    expect(factSourceKey("some_new_ministry")).toBe("other");
  });

  it("labels fictional demo records as demo, never as a real institution", () => {
    expect(factSourceKey("demo:tarim")).toBe("demo");
    expect(factSourceKey("demo:eu")).toBe("demo");
  });

  it("only ever returns keys that resolve in common:factSource", () => {
    const sources = ["tarim:x", "gubis", "titck:1", "eu_x", "rapex_safety_gate", "demo:tarim", "unknown"];
    for (const s of sources) {
      const key = factSourceKey(s)!;
      expect(factSource[key]).toBeTruthy();
    }
  });
});
