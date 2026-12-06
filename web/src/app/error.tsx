"use client";

import { RouteError } from "@/components/ui/RouteError";

/**
 * Root error boundary. Catches uncaught render errors anywhere below the root
 * layout (all route groups) and shows a recoverable fallback instead of a blank
 * page on Lambda. Root-layout crashes are handled by `global-error.tsx`.
 *
 * Next 16.2 passes `unstable_retry`; older minors pass `reset`. Accept both.
 */
export default function AppError({
  error,
  reset,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  reset?: () => void;
  unstable_retry?: () => void;
}) {
  return <RouteError error={error} retry={unstable_retry ?? reset} />;
}
