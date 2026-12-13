import * as Sentry from "@sentry/nextjs";
import { sentryInitOptions } from "@/lib/crashReporting";

// Browser crash-reporting init (Next 16 App Router runs this before hydration).
// No-op unless NEXT_PUBLIC_SENTRY_DSN is set — see src/lib/crashReporting.ts.
Sentry.init(sentryInitOptions("client"));

// Instruments client-side navigations so route changes show up as transactions.
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
