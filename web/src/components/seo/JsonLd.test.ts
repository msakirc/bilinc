import { describe, it, expect } from "vitest";
import { serializeJsonLd } from "./JsonLd";

// The listing page now injects USER-authored content (fact statements, reporter
// usernames, product/brand names) into a JSON-LD <script> — so breakout escaping
// is a security property, not cosmetics.
describe("serializeJsonLd", () => {
  it("neutralizes a </script> breakout attempt while round-tripping", () => {
    const evil = { name: "foo</script><script>alert(document.cookie)</script>" };
    const out = serializeJsonLd(evil);
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
    expect(out).not.toMatch(/<\/script>/i);
    expect(JSON.parse(out)).toEqual(evil); // \uXXXX escapes are still valid JSON
  });

  it("escapes ampersands", () => {
    const out = serializeJsonLd({ name: "A & B" });
    expect(out).toContain("\\u0026");
    expect(out).not.toContain("&");
    expect(JSON.parse(out)).toEqual({ name: "A & B" });
  });

  it("escapes the U+2028 / U+2029 JS line separators", () => {
    const ls = String.fromCharCode(0x2028);
    const ps = String.fromCharCode(0x2029);
    const out = serializeJsonLd({ a: ls, b: ps });
    expect(out).not.toContain(ls);
    expect(out).not.toContain(ps);
    expect(out).toContain("\\u2028");
    expect(out).toContain("\\u2029");
    expect(JSON.parse(out)).toEqual({ a: ls, b: ps });
  });
});
