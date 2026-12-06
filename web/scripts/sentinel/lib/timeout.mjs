// web/scripts/sentinel/lib/timeout.mjs
export function withTimeout(promise, ms, label = 'probe') {
  let t;
  const timeout = new Promise((_, reject) => {
    t = setTimeout(() => reject(new Error(`timeout after ${ms}ms: ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}
