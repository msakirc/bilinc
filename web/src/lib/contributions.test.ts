import { describe, it, expect } from "vitest";
import { isContributionLocked, isLockError } from "./contributions";

// Mirrors the mobile edit-lock predicate (mobile/src/lib/contributions.ts) and
// the server triggers in db/edit_lock_after_vote.sql: editable only until the
// first community vote.

describe("isContributionLocked — reviews", () => {
  it("is unlocked with no votes", () => {
    expect(isContributionLocked({ type: "review", review_votes: [{ count: 0 }] })).toBe(false);
    expect(isContributionLocked({ type: "review", review_votes: [] })).toBe(false);
    expect(isContributionLocked({ type: "review", review_votes: null })).toBe(false);
  });

  it("is locked once any vote exists", () => {
    expect(isContributionLocked({ type: "review", review_votes: [{ count: 1 }] })).toBe(true);
  });
});

describe("isContributionLocked — facts", () => {
  it("is unlocked while pending with no checks/votes", () => {
    expect(
      isContributionLocked({ type: "fact", verification_status: "pending", fact_checks: [{ count: 0 }], fact_votes: [{ count: 0 }] }),
    ).toBe(false);
  });

  it("is locked once it leaves pending", () => {
    expect(isContributionLocked({ type: "fact", verification_status: "verified", fact_checks: [], fact_votes: [] })).toBe(true);
    expect(isContributionLocked({ type: "fact", verification_status: "disputed", fact_checks: [], fact_votes: [] })).toBe(true);
  });

  it("is locked once a check or vote exists", () => {
    expect(isContributionLocked({ type: "fact", verification_status: "pending", fact_checks: [{ count: 1 }], fact_votes: [] })).toBe(true);
    expect(isContributionLocked({ type: "fact", verification_status: "pending", fact_checks: [], fact_votes: [{ count: 2 }] })).toBe(true);
  });

  it("fails safe (locked) when status is missing", () => {
    expect(isContributionLocked({ type: "fact" })).toBe(true);
  });
});

describe("isLockError", () => {
  it("detects the server lock triggers", () => {
    expect(isLockError(new Error("review_locked: has votes"))).toBe(true);
    expect(isLockError({ message: "fact_locked: verified" })).toBe(true);
  });

  it("ignores unrelated errors", () => {
    expect(isLockError(new Error("network down"))).toBe(false);
    expect(isLockError(null)).toBe(false);
    expect(isLockError("boom")).toBe(false);
  });
});
