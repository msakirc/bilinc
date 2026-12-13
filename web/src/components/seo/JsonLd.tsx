// Server component: emits a JSON-LD <script> for structured data. Rendered into
// the page DOM (Googlebot reads it). `data` is a schema.org object or an array
// of them. Server-only — no "use client".

// Serialize schema.org data for safe inline injection. JSON.stringify does NOT
// escape `<`, `>`, `&`, or the U+2028/U+2029 line separators, so a value that
// contains the literal `</script>` (or a JS line terminator) would break out of
// the <script> element — a stored-XSS vector now that USER-authored content
// (fact statements, reporter usernames, product/brand names) flows into
// ClaimReview / Product JSON-LD. Escaping to \uXXXX keeps the JSON byte-for-byte
// valid while making breakout impossible.
export function serializeJsonLd(data: object | object[]): string {
  // RegExp built from a double-escaped string so the source carries no literal
  // U+2028/U+2029 (they are invisible + fragile in source files).
  const LINE_SEP = new RegExp("[\\u2028\\u2029]", "g");
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(LINE_SEP, (c) => "\\u" + c.charCodeAt(0).toString(16));
}

export function JsonLd({ data }: { data: object | object[] }) {
  return (
    <script
      type="application/ld+json"
      // Schema.org JSON — our own server-built objects, escaped by serializeJsonLd
      // so embedded UGC can't break out of the <script> element.
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
