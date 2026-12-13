import * as Sentry from "@sentry/nextjs";
import { sentryInitOptions } from "@/lib/crashReporting";

/**
 * Server + edge runtime crash-reporting init (Next 16 App Router). Runs once
 * per runtime at boot. No-op unless NEXT_PUBLIC_SENTRY_DSN is set — see
 * `src/lib/crashReporting.ts`. The client runtime inits separately in
 * `src/instrumentation-client.ts`.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    Sentry.init(sentryInitOptions("server"));
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    Sentry.init(sentryInitOptions("edge"));
  }
}

// Captures errors thrown in Server Components, route handlers, and middleware
// (Next's onRequestError hook). Runs through the configured beforeSend, so the
// PII/request scrub in scrubEvent applies to request data here too.
export const onRequestError = Sentry.captureRequestError;
