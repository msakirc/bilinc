import { describe, it, expect } from "vitest";
import { scrubEvent, scrubBreadcrumb } from "./crashReporting";

describe("scrubEvent", () => {
  it("force-drops the client IP / user identity", () => {
    const out = scrubEvent({ user: { id: "u1", ip_address: "1.2.3.4", email: "a@b.com" } });
    expect(out.user).toEqual({ ip_address: null });
  });

  it("strips request headers/cookies/data/query_string (auth cookie lives here)", () => {
    const out = scrubEvent({
      request: {
        url: "/x",
        headers: { cookie: "sb-access-token=secret" },
        cookies: { "sb-access-token": "secret" },
        data: { password: "p" },
        query_string: "token=abc",
      },
    });
    expect(out.request.headers).toBeUndefined();
    expect(out.request.cookies).toBeUndefined();
    expect(out.request.data).toBeUndefined();
    expect(out.request.query_string).toBeUndefined();
    expect(out.request.url).toBe("/x"); // non-sensitive field preserved
  });

  it("denylist-scrubs PII keys in extra, recursively, keeping safe keys", () => {
    const out = scrubEvent({
      extra: {
        listingId: "abc",
        email: "a@b.com",
        nested: { vkn: "1234567890", token: "t", keepMe: 1 },
      },
    });
    expect(out.extra.listingId).toBe("abc");
    expect(out.extra.email).toBeUndefined();
    expect(out.extra.nested.vkn).toBeUndefined();
    expect(out.extra.nested.token).toBeUndefined();
    expect(out.extra.nested.keepMe).toBe(1);
  });

  it("does not hang on circular references", () => {
    const cyclic: Record<string, unknown> = { keepMe: 1 };
    cyclic.self = cyclic;
    const out = scrubEvent({ extra: cyclic });
    expect(out.extra.keepMe).toBe(1);
  });
});

describe("scrubBreadcrumb", () => {
  it("drops console/http/xhr/fetch crumbs (can leak logged args + signed URLs)", () => {
    expect(scrubBreadcrumb({ category: "console" })).toBeNull();
    expect(scrubBreadcrumb({ category: "http" })).toBeNull();
    expect(scrubBreadcrumb({ category: "xhr" })).toBeNull();
    expect(scrubBreadcrumb({ category: "fetch" })).toBeNull();
    expect(scrubBreadcrumb({ type: "http" })).toBeNull();
  });

  it("keeps non-sensitive crumbs", () => {
    const crumb = { category: "navigation" };
    expect(scrubBreadcrumb(crumb)).toBe(crumb);
  });
});
