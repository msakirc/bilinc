// web/scripts/sentinel/__tests__/web.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { probeWeb } from '../probes/web.mjs';

const html = (t) => ({ ok: true, status: 200, text: async () => `<html>${t}</html>` });
describe('probeWeb', () => {
  it('ok when 200 and the live-data token is present', async () => {
    const fetch = vi.fn().mockResolvedValue(html('Hoş geldin Bilinç'));
    const r = await probeWeb('https://x/', 'Bilinç', { fetch });
    expect(r.ok).toBe(true);
  });
  it('fails on non-200 (availability)', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, status: 502, text: async () => '' });
    const r = await probeWeb('https://x/', 'Bilinç', { fetch });
    expect(r.ok).toBe(false);
    expect(r.evidence).toContain('502');
  });
  it('fails when the token is missing (cached shell / broken render)', async () => {
    const fetch = vi.fn().mockResolvedValue(html('nope'));
    const r = await probeWeb('https://x/', 'Bilinç', { fetch });
    expect(r.ok).toBe(false);
    expect(r.evidence).toContain('token missing');
  });
});
