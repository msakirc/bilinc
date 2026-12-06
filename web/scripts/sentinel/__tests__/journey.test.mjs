import { describe, it, expect, vi } from 'vitest';
import { runJourney, assertNoWriteSpecs } from '../probes/journey.mjs';

describe('journey', () => {
  it('ok on spawn exit 0', async () => {
    const spawn = vi.fn().mockResolvedValue({ code: 0, stderr: '' });
    const r = await runJourney({ baseUrl: 'https://p/', specs: ['e2e/smoke.spec.ts'] }, { spawn });
    expect(r.ok).toBe(true);
    const args = spawn.mock.calls[0][1];
    expect(args).toContain('--project=guest');
    expect(args).toContain('--retries=0');
    const opts = spawn.mock.calls[0][2];
    expect(opts.timeout).toBe(170000); // kills a hung child before the 180s outer withTimeout
    expect(opts.killSignal).toBe('SIGKILL');
  });
  it('fails on nonzero exit', async () => {
    const spawn = vi.fn().mockResolvedValue({ code: 1, stderr: 'search step failed' });
    const r = await runJourney({ baseUrl: 'https://p/', specs: ['e2e/smoke.spec.ts'] }, { spawn });
    expect(r.ok).toBe(false);
    expect(r.evidence).toContain('search step');
  });
  it('rejects write/authed/admin specs (prod-safety)', () => {
    expect(() => assertNoWriteSpecs(['e2e/smoke.spec.ts', 'e2e/review-submit.authed.spec.ts'])).toThrow(/authed/);
  });
  it('never sets E2E_ALLOW_WRITE', async () => {
    const spawn = vi.fn().mockResolvedValue({ code: 0, stderr: '' });
    await runJourney({ baseUrl: 'https://p/', specs: ['e2e/smoke.spec.ts'] }, { spawn });
    const env = spawn.mock.calls[0][2].env;
    expect(env.E2E_ALLOW_WRITE).toBeUndefined();
  });
});
