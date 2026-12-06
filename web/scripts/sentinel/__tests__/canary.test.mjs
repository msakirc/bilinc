// web/scripts/sentinel/__tests__/canary.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { probeRecent, probeSearch } from '../probes/canary.mjs';

describe('canary', () => {
  it('probeRecent ok when items returned', async () => {
    const ddb = { getRecentByType: vi.fn().mockResolvedValue([{ id: '1' }, { id: '2' }]) };
    const r = await probeRecent(ddb, 'business');
    expect(r.ok).toBe(true);
    expect(r.evidence).toContain('2');
  });
  it('probeRecent fails on zero items (content)', async () => {
    const ddb = { getRecentByType: vi.fn().mockResolvedValue([]) };
    const r = await probeRecent(ddb, 'business');
    expect(r.ok).toBe(false);
  });
  it('probeSearch surfaces the error message', async () => {
    const search = { searchListings: vi.fn().mockRejectedValue(new Error('proxy HTTP 503')) };
    const r = await probeSearch(search, 'Test');
    expect(r.ok).toBe(false);
    expect(r.evidence).toContain('503');
  });
});
