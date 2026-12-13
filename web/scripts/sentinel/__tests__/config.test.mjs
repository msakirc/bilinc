// web/scripts/sentinel/__tests__/config.test.mjs
import { describe, it, expect } from 'vitest';
import { loadConfig } from '../config.mjs';

describe('loadConfig', () => {
  it('applies public defaults and requires a launch table', () => {
    const c = loadConfig({ SENTINEL_LAUNCH_TABLE: 'bilinc-catalog-v2' });
    expect(c.launchTable).toBe('bilinc-catalog-v2');
    expect(c.region).toBe('eu-central-1');
    expect(c.cognitoPoolId).toMatch(/^eu-central-1:/);
    expect(c.searchUrl).toContain('lambda-url');
    expect(c.cadences.cheapMs).toBeGreaterThan(0);
    expect(c.searchQuery).toBe('Market');
  });
  it('throws when the launch table is missing', () => {
    expect(() => loadConfig({})).toThrow(/SENTINEL_LAUNCH_TABLE/);
  });
  it('detects dry-run when no telegram token', () => {
    const c = loadConfig({ SENTINEL_LAUNCH_TABLE: 't' });
    expect(c.telegram.dryRun).toBe(true);
  });
});
