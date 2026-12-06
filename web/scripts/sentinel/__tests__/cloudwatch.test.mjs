import { describe, it, expect, vi } from 'vitest';
import { probeThrottle } from '../probes/cloudwatch.mjs';

describe('probeThrottle', () => {
  it('ok when throttle sum is zero', async () => {
    const cw = { getSum: vi.fn().mockResolvedValue(0) };
    const r = await probeThrottle(cw, 'bilinc-catalog-v2');
    expect(r.ok).toBe(true);
  });
  it('fails when throttle events accumulate', async () => {
    const cw = { getSum: vi.fn().mockResolvedValue(42) };
    const r = await probeThrottle(cw, 'bilinc-catalog-v2');
    expect(r.ok).toBe(false);
    expect(r.evidence).toContain('42');
  });
});
