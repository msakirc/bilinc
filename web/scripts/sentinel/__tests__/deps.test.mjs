// web/scripts/sentinel/__tests__/deps.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { probeCertDays, probeStoreListing } from '../probes/deps.mjs';

describe('deps probes', () => {
  it('cert ok when far from expiry', async () => {
    const now = Date.parse('2026-08-01T00:00:00Z');
    const getCert = vi.fn().mockResolvedValue({ validTo: '2026-11-01T00:00:00Z' });
    const r = await probeCertDays('x', 14, { getCert, now: () => now });
    expect(r.ok).toBe(true);
  });
  it('cert fails when inside the warning window', async () => {
    const now = Date.parse('2026-08-01T00:00:00Z');
    const getCert = vi.fn().mockResolvedValue({ validTo: '2026-08-05T00:00:00Z' });
    const r = await probeCertDays('x', 14, { getCert, now: () => now });
    expect(r.ok).toBe(false);
    expect(r.evidence).toMatch(/4 day/);
  });
  it('store listing fails when the takedown text appears despite 200', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => 'uygulama artık mevcut değil' });
    const r = await probeStoreListing('https://play/x', ['Bilinç'], { fetch });
    expect(r.ok).toBe(false);
  });
  it('store listing ok when the app title is present', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '... Bilinç ...' });
    const r = await probeStoreListing('https://play/x', ['Bilinç'], { fetch });
    expect(r.ok).toBe(true);
  });
});
