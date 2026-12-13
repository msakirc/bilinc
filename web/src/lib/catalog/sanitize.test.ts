import { describe, it, expect } from "vitest";
import {
  clampLimit,
  clampOffset,
  capQuery,
  capField,
  MAX_LIMIT,
  MAX_OFFSET,
  MAX_QUERY_LEN,
  MAX_FIELD_LEN,
} from "./sanitize";

describe("clampLimit", () => {
  it("uses the fallback when absent or non-numeric", () => {
    expect(clampLimit(undefined, 20)).toBe(20);
    expect(clampLimit("50", 20)).toBe(20);
    expect(clampLimit(NaN, 20)).toBe(20);
    expect(clampLimit(Infinity, 20)).toBe(20);
  });
  it("caps absurd page sizes at MAX_LIMIT", () => {
    expect(clampLimit(100000, 20)).toBe(MAX_LIMIT);
    expect(clampLimit(MAX_LIMIT + 1, 20)).toBe(MAX_LIMIT);
  });
  it("floors to at least 1 and truncates fractions", () => {
    expect(clampLimit(0, 20)).toBe(1);
    expect(clampLimit(-5, 20)).toBe(1);
    expect(clampLimit(10.9, 20)).toBe(10);
  });
});

describe("clampOffset", () => {
  it("defaults to 0 when absent or invalid", () => {
    expect(clampOffset(undefined)).toBe(0);
    expect(clampOffset("10")).toBe(0);
    expect(clampOffset(-1)).toBe(0);
  });
  it("caps at MAX_OFFSET", () => {
    expect(clampOffset(1_000_000)).toBe(MAX_OFFSET);
    expect(clampOffset(123)).toBe(123);
  });
});

describe("capQuery", () => {
  it("returns empty string for non-strings", () => {
    expect(capQuery(undefined)).toBe("");
    expect(capQuery(42)).toBe("");
  });
  it("truncates to MAX_QUERY_LEN", () => {
    expect(capQuery("a".repeat(500))).toHaveLength(MAX_QUERY_LEN);
    expect(capQuery("kebap")).toBe("kebap");
  });
});

describe("capField", () => {
  it("keeps undefined undefined and drops empties", () => {
    expect(capField(undefined)).toBeUndefined();
    expect(capField(123)).toBeUndefined();
    expect(capField("")).toBeUndefined();
  });
  it("truncates to MAX_FIELD_LEN", () => {
    expect(capField("x".repeat(200))).toHaveLength(MAX_FIELD_LEN);
    expect(capField("business")).toBe("business");
  });
});
