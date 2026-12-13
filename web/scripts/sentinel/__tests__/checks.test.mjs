// web/scripts/sentinel/__tests__/checks.test.mjs
import { describe, it, expect } from 'vitest';
import { buildChecks } from '../checks.mjs';
import { loadConfig } from '../config.mjs';

const cfg = loadConfig({ SENTINEL_LAUNCH_TABLE: 'bilinc-catalog-v2', NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'k', SENTINEL_SENTRY_TOKEN: 'T' });

describe('buildChecks', () => {
  it('produces uniquely-ided checks across all planes', () => {
    const checks = buildChecks(cfg);
    const ids = checks.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(checks.map((c) => c.plane))).toEqual(new Set(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']));
  });
  it('marks availability checks hardDownCapable and content checks not', () => {
    const checks = buildChecks(cfg);
    expect(checks.find((c) => c.id === 'web-domain').hardDownCapable).toBe(true);
    expect(checks.find((c) => c.id === 'canary-owner-chain').hardDownCapable).toBe(false);
  });
  it('gates the throttle check by load and gives every check a timeout', () => {
    const checks = buildChecks(cfg);
    expect(checks.find((c) => c.id === 'ddb-throttle').gatedByLoad).toBe(true);
    expect(checks.every((c) => c.timeoutMs > 0)).toBe(true);
  });
});
