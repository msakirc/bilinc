/**
 * Crash reporting (web) — the Next.js counterpart of mobile's
 * `src/services/crashReporting.ts`, with the SAME PII-scrubbing discipline.
 *
 * Env-gated: active ONLY when NEXT_PUBLIC_SENTRY_DSN is set. With no DSN,
 * Sentry.init is a no-op and `captureException` falls back to console.error,
 * so local dev / contributors without a DSN are unaffected.
 *
 * Where init happens (Next 16 App Router, @sentry/nextjs):
 *   - server + edge runtimes → `src/instrumentation.ts` (register)
 *   - browser               → `src/instrumentation-client.ts`
 * Each calls `sentryInitOptions(runtime)` from here so the scrubbing is shared.
 *
 * Setup checklist (one-time):
 *   1. sentry.io → create a Next.js project → copy the DSN.
 *   2. Set NEXT_PUBLIC_SENTRY_DSN (`.env.local` locally; SST/CloudFront env in
 *      deploy). Optionally SENTRY_ORG / SENTRY_PROJECT / SENTRY_AUTH_TOKEN to
 *      upload sourcemaps at build (see `withSentryConfig` in next.config.ts).
 */
import * as Sentry from "@sentry/nextjs";

export const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;

/** The exact options object Sentry.init expects (varies per runtime bundle). */
export type SentryInitOptions = Parameters<typeof Sentry.init>[0];
const IS_PROD = process.env.NODE_ENV === "production";

/**
 * Keys whose values may carry PII or secrets. Matched case-insensitively
 * against object keys in event.extra / event.contexts. Covers Bilinç-specific
 * sensitive fields (security-question answers, VKN/TCKN tax/national IDs,
 * signed document URLs) plus generic auth/contact identifiers. Mirrors mobile.
 */
const PII_KEY_RE = /username|answer|vkn|tckn|document|token|phone|email|password/i;

/**
 * Recursively delete keys matching PII_KEY_RE from a plain object/array tree.
 * Mutates in place. Guards against cycles via a visited set and caps depth so
 * a pathological payload can never hang the beforeSend hook.
 */
function scrubPii(value: unknown, seen: WeakSet<object> = new WeakSet(), depth = 0): void {
  if (depth > 8 || value === null || typeof value !== "object") return;
  if (seen.has(value as object)) return;
  seen.add(value as object);

  if (Array.isArray(value)) {
    for (const item of value) scrubPii(item, seen, depth + 1);
    return;
  }

  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (PII_KEY_RE.test(key)) {
      delete obj[key];
      continue;
    }
    scrubPii(obj[key], seen, depth + 1);
  }
}

/**
 * Strip personally-identifying data from a Sentry event before it leaves the
 * server/browser. Exported for unit testing. Never drops the event — crash
 * signal is the whole point.
 *
 * Scrubs:
 *   - event.user    → force-drop the client IP (Sentry attaches it server-side
 *     from the ingest connection unless ip_address is explicitly null).
 *   - event.request → headers/cookies/data/query_string can hold the Supabase
 *     auth cookie, tokens, or request bodies. CRITICAL on web.
 *   - event.extra / event.contexts → denylist scrub (see PII_KEY_RE).
 */
// Minimal structural view of a Sentry event — only the fields we scrub. The
// runtime object is a full ErrorEvent/TransactionEvent; sentryInitOptions casts
// the whole options bag back to Sentry's types at the boundary.
type ScrubbableEvent = {
  user?: unknown;
  request?: Record<string, unknown>;
  extra?: unknown;
  contexts?: unknown;
};

export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  (event as ScrubbableEvent).user = { ip_address: null };

  if (event.request) {
    delete event.request.headers;
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
  }

  if (event.extra) scrubPii(event.extra);
  if (event.contexts) scrubPii(event.contexts);

  return event;
}

/**
 * Drop breadcrumbs that can leak data. console breadcrumbs echo log args;
 * http/xhr/fetch breadcrumbs carry full URLs — including signed document URLs
 * whose query string IS the credential. Returns null to drop the crumb.
 */
export function scrubBreadcrumb<T extends { category?: string; type?: string }>(crumb: T): T | null {
  const cat = crumb?.category ?? "";
  const type = crumb?.type ?? "";
  if (cat === "console" || cat === "http" || cat === "xhr" || cat === "fetch" || type === "http") {
    return null;
  }
  return crumb;
}

/**
 * Shared Sentry.init options for every runtime. `runtime` only tweaks the
 * environment tag; the PII hardening is identical everywhere.
 */
export function sentryInitOptions(runtime: "server" | "edge" | "client"): SentryInitOptions {
  return {
    dsn: SENTRY_DSN,
    environment: IS_PROD ? "production" : "development",
    // Perf tracing. Kept low in prod so it can't exhaust the Sentry free-tier
    // span quota and starve error capture. Tune per-env via
    // NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE without a code change.
    tracesSampleRate: process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE
      ? Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE)
      : IS_PROD
        ? 0.05
        : 1.0,
    // Never attach IP / user identity by default.
    sendDefaultPii: false,
    // Only ship events from production builds — `next dev` should not pollute
    // the prod project or burn quota. (NODE_ENV=production during `next build`,
    // so deploy builds + Lambda runtime still report.)
    enabled: IS_PROD && !!SENTRY_DSN,
    initialScope: { tags: { runtime } },
    // Last-chance client/server-side scrub of every event + transaction. Cast:
    // scrubEvent is intentionally event-shape-agnostic; Sentry's per-runtime
    // ErrorEvent/TransactionEvent return types are satisfied structurally.
    beforeSend: (event: ScrubbableEvent) => scrubEvent(event),
    beforeSendTransaction: (event: ScrubbableEvent) => scrubEvent(event),
    beforeBreadcrumb: (crumb: { category?: string; type?: string }) => scrubBreadcrumb(crumb),
    // scrubEvent returns the SAME object it received, so each scrubbed event is
    // structurally still its ErrorEvent/TransactionEvent — hence unknown-cast.
  } as unknown as SentryInitOptions;
}

/**
 * Report a caught exception. No-op-safe: falls back to console.error when no
 * DSN is configured. Use in error boundaries and in route handlers that
 * swallow errors (so the swallowed failure still reaches Sentry).
 */
export function captureException(error: unknown, context?: Record<string, unknown>): void {
  if (SENTRY_DSN) {
    Sentry.captureException(error, context ? { extra: context } : undefined);
    return;
  }
  console.error("[crashReporting] captureException:", error, context ?? "");
}
