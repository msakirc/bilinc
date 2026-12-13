import { describe, it, expect } from "vitest";
import { tierOf } from "./tier";

describe("tierOf", () => {
  it("returns 'holding' when orgKind is 'holding'", () => {
    expect(tierOf({ orgKind: "holding" })).toBe("holding");
  });

  it("returns 'company' when orgKind is 'company'", () => {
    expect(tierOf({ orgKind: "company" })).toBe("company");
  });

  it("returns 'brand' when orgKind is 'brand'", () => {
    expect(tierOf({ orgKind: "brand" })).toBe("brand");
  });

  it("falls back to entityType 'product' when orgKind is absent", () => {
    expect(tierOf({ entityType: "product" })).toBe("product");
  });

  it("falls back to entityType 'business' when orgKind is absent", () => {
    expect(tierOf({ entityType: "business" })).toBe("business");
  });

  it("falls back to entityType 'work' when orgKind is absent", () => {
    expect(tierOf({ entityType: "work" })).toBe("work");
  });

  it("defaults to 'brand' when neither orgKind nor entityType matches", () => {
    expect(tierOf({})).toBe("brand");
    expect(tierOf({ orgKind: null, entityType: null })).toBe("brand");
    expect(tierOf({ orgKind: "unknown", entityType: "unknown" })).toBe("brand");
  });

  it("orgKind beats entityType when both are present", () => {
    expect(tierOf({ orgKind: "holding", entityType: "business" })).toBe("holding");
    expect(tierOf({ orgKind: "company", entityType: "product" })).toBe("company");
    expect(tierOf({ orgKind: "brand", entityType: "work" })).toBe("brand");
  });

  it("falls through to entityType when orgKind is an unrecognised value", () => {
    expect(tierOf({ orgKind: "dealer", entityType: "business" })).toBe("business");
  });
});
