// fetch with a hard deadline. The catalog/search data layer calls remote AWS
// endpoints (Cognito, the Lambda search proxy, DynamoDB); none of the callers
// set a timeout, so a slow or unreachable endpoint would hang the request (and
// thus the Next route) indefinitely. An AbortController bounds every call so
// failures surface fast and degrade to the empty/error UI instead of spinning.
const DEFAULT_TIMEOUT_MS = 8000;

export async function fetchWithTimeout(
  input: string | URL,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
