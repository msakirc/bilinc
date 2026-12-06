import { describe, it, expect } from "vitest";
import { votePercents, tallyFactCounts, tierSafetyAlerts } from "./factStats";

describe("votePercents", () => {
  it("splits verify vs dispute into rounded percentages summing to 100", () => {
    const p = votePercents(142, 81);
    expect(p.truePct).toBe(64);
    expect(p.falsePct).toBe(36);
    expect(p.truePct + p.falsePct).toBe(100);
  });
  it("returns 50/50 when there are no votes (neutral bar)", () => {
    expect(votePercents(0, 0)).toEqual({ truePct: 50, falsePct: 50 });
  });
});

describe("tallyFactCounts", () => {
  const rows = [
    { listing_id: "a", category: "safety", verification_status: "verified" },
    { listing_id: "a", category: "health", verification_status: "verified" },
    { listing_id: "a", category: "safety", verification_status: "pending" },
    { listing_id: "b", category: "labor", verification_status: "verified" },
  ];
  it("counts verified facts per listing", () => {
    const m = tallyFactCounts(rows);
    expect(m.a.verifiedCount).toBe(2);
    expect(m.b.verifiedCount).toBe(1);
  });
  it("flags tagsis = a verified safety fact", () => {
    const m = tallyFactCounts(rows);
    expect(m.a.hasTagsis).toBe(true);
    expect(m.b.hasTagsis).toBe(false);
  });
  it("ignores listings with no verified facts", () => {
    const m = tallyFactCounts([{ listing_id: "c", category: "safety", verification_status: "pending" }]);
    expect(m.c).toBeUndefined();
  });
});

describe("tierSafetyAlerts", () => {
  const now = Date.parse("2026-06-23T00:00:00Z");
  const days = (n: number) => new Date(now - n * 86_400_000).toISOString();

  it("flags facts within the window fresh, older ones ongoing", () => {
    const out = tierSafetyAlerts(
      [{ id: "new", created_at: days(10) }, { id: "old", created_at: days(120) }],
      now,
    );
    expect(out.find((f) => f.id === "new")!.isFresh).toBe(true);
    expect(out.find((f) => f.id === "old")!.isFresh).toBe(false);
  });
  it("respects a custom freshness window", () => {
    const out = tierSafetyAlerts([{ id: "x", created_at: days(30) }], now, 14);
    expect(out[0].isFresh).toBe(false);
  });
  it("treats missing/invalid dates as not fresh (never falsely 'new')", () => {
    const out = tierSafetyAlerts([{ id: "a", created_at: null }, { id: "b" }], now);
    expect(out.every((f) => f.isFresh === false)).toBe(true);
  });
  it("preserves input order (query already sorts newest-first)", () => {
    const out = tierSafetyAlerts([{ id: "1", created_at: days(1) }, { id: "2", created_at: days(2) }], now);
    expect(out.map((f) => f.id)).toEqual(["1", "2"]);
  });
});
