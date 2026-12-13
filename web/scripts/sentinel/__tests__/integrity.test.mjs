import { describe, it, expect } from 'vitest';
import { probeTableDivergence } from '../probes/integrity.mjs';

describe('probeTableDivergence', () => {
  it('ok when web+mobile match the launch table', async () => {
    const r = await probeTableDivergence({ launchTable: 'v2', webTable: 'v2', mobileTable: 'v2' });
    expect(r.ok).toBe(true);
  });
  it('fails when an app points at a different table', async () => {
    const r = await probeTableDivergence({ launchTable: 'v2', webTable: 'blue', mobileTable: 'v2' });
    expect(r.ok).toBe(false);
    expect(r.evidence).toContain('web=blue');
  });
});
