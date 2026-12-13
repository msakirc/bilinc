// web/scripts/sentinel/__tests__/tier.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { runTier } from '../runner.mjs';
import { emptyState } from '../lib/state.mjs';

const okCheck = { id: 'a', plane: 'p1', severity: 'page', tier: 'cheap', hardDownCapable: true, timeoutMs: 50, probe: async () => ({ ok: true }) };
const failCheck = { id: 'b', plane: 'p3', severity: 'page', tier: 'cheap', hardDownCapable: true, timeoutMs: 50, probe: async () => ({ ok: false, evidence: 'HTTP 500' }) };

describe('runTier', () => {
  it('evaluates all cheap checks, pages the failure after threshold, and reports pagePlanes', async () => {
    const page = vi.fn();
    const state = emptyState();
    // Pre-seed one consecutive fail so the next tick hits threshold=2 and pages.
    state.checks.b = { status: 'fail', consecutiveFails: 1, alerted: false, lastGood: null, lastChange: 900 };
    const r = await runTier([okCheck, failCheck], 'cheap', state, { now: () => 1000, threshold: 2, page, loadRunning: false });
    expect(r.completed).toBe(true);
    expect(page).toHaveBeenCalledTimes(1);
    expect(r.pagePlanes).toContain('p3');
    expect(state.checks.b.alerted).toBe(true);
  });
  it('does not latch alerted when page send fails (will retry next tick)', async () => {
    const page = vi.fn().mockResolvedValue({ sent: false });
    const state = emptyState();
    state.checks.b = { status: 'fail', consecutiveFails: 1, alerted: false, lastGood: null, lastChange: 900 };
    await runTier([failCheck], 'cheap', state, { now: () => 1000, threshold: 2, page, loadRunning: false });
    expect(state.checks.b.alerted).toBe(false);
  });
  it('latches alerted when page send succeeds', async () => {
    const page = vi.fn().mockResolvedValue({ sent: true });
    const state = emptyState();
    state.checks.b = { status: 'fail', consecutiveFails: 1, alerted: false, lastGood: null, lastChange: 900 };
    await runTier([failCheck], 'cheap', state, { now: () => 1000, threshold: 2, page, loadRunning: false });
    expect(state.checks.b.alerted).toBe(true);
  });
  it('latches alerted on a dry-run send (dryRun must NOT re-page every tick)', async () => {
    const page = vi.fn().mockResolvedValue({ sent: false, dryRun: true });
    const state = emptyState();
    state.checks.b = { status: 'fail', consecutiveFails: 1, alerted: false, lastGood: null, lastChange: 900 };
    await runTier([failCheck], 'cheap', state, { now: () => 1000, threshold: 2, page, loadRunning: false });
    expect(state.checks.b.alerted).toBe(true); // dryRun is treated as delivered — no retry loop
  });
  it('skips gatedByLoad checks while the load runs', async () => {
    const gated = { ...failCheck, id: 'c', gatedByLoad: true };
    const page = vi.fn();
    const state = emptyState();
    const r = await runTier([gated], 'cheap', state, { now: () => 1, threshold: 2, page, loadRunning: true });
    expect(page).not.toHaveBeenCalled();
    expect(r.completed).toBe(true);
  });
});
