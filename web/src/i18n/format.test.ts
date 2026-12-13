import { describe, it, expect } from "vitest";
import { localeTag, formatDate, formatNumber } from "./format";

describe("localeTag", () => {
  it("maps app locales to BCP-47 tags", () => {
    expect(localeTag("tr")).toBe("tr-TR");
    expect(localeTag("en")).toBe("en-US");
  });
  it("falls back to Turkish for any unknown locale", () => {
    expect(localeTag("de")).toBe("tr-TR");
    expect(localeTag("")).toBe("tr-TR");
  });
});

describe("formatNumber", () => {
  it("groups thousands per the locale (tr uses '.', en uses ',')", () => {
    expect(formatNumber("tr", 1234567)).toBe("1.234.567");
    expect(formatNumber("en", 1234567)).toBe("1,234,567");
  });
  it("routes an unknown locale through the tr fallback", () => {
    expect(formatNumber("zz", 1234567)).toBe("1.234.567");
  });
  it("honours Intl number options", () => {
    expect(formatNumber("en", 0.5, { style: "percent" })).toBe("50%");
  });
});

describe("formatDate", () => {
  // Noon local time so the day never shifts across time zones.
  const d = new Date(2026, 5, 27, 12, 0, 0);

  it("renders the month name in the locale's language", () => {
    const en = formatDate("en", d);
    expect(en).toContain("June");
    expect(en).toContain("27");
    expect(en).toContain("2026");

    const tr = formatDate("tr", d);
    expect(tr).toContain("Haziran");
    expect(tr).toContain("27");
  });

  it("respects custom DateTimeFormat options", () => {
    expect(formatDate("en", d, { year: "numeric", month: "2-digit", day: "2-digit" })).toContain("06");
  });
});
