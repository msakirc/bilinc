import { describe, it, expect, vi } from 'vitest';
import { probeSentryFatals } from '../probes/sentry.mjs';

const cfg = { org: 'o', webProject: 'p', token: 'T' };
describe('probeSentryFatals', () => {
  it('ok when no new fatal issues in the window', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => [] });
    const r = await probeSentryFatals(cfg, 'p', { fetch });
    expect(r.ok).toBe(true);
  });
  it('fails (advisory) when a fatal issue appears', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => [{ id: '1', title: 'Boom', count: '3' }] });
    const r = await probeSentryFatals(cfg, 'p', { fetch });
    expect(r.ok).toBe(false);
    expect(r.evidence).toContain('Boom');
  });
  it('is a no-op skip when token missing', async () => {
    const fetch = vi.fn();
    const r = await probeSentryFatals({ ...cfg, token: '' }, 'p', { fetch });
    expect(r.ok).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});
