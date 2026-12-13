// web/scripts/sentinel/__tests__/reliability.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { evaluateCheck, runTier } from '../runner.mjs';
import { emptyState, blankCheckState } from '../lib/state.mjs';

describe('reliability', () => {
  it('a hung probe trips its per-probe timeout and resolves as a failure (tick still completes)', async () => {
    const hung = { id: 'h', plane: 'p3', severity: 'page', hardDownCapable: true, timeoutMs: 30, probe: () => new Promise(() => {}) };
    const { result } = await evaluateCheck(hung, blankCheckState(), 1, 2);
    expect(result.ok).toBe(false);
    expect(result.evidence).toMatch(/timeout/);
  });
  it('runTier completes (heartbeat-gate = true) even when a probe hangs', async () => {
    const hung = { id: 'h', plane: 'p3', severity: 'page', tier: 'cheap', hardDownCapable: true, timeoutMs: 30, probe: () => new Promise(() => {}) };
    const state = emptyState();
    const r = await runTier([hung], 'cheap', state, { now: () => 1, threshold: 2, page: vi.fn(), loadRunning: false });
    expect(r.completed).toBe(true); // → caller writes heartbeat; a wedged single probe does NOT wedge the tick
  });
  it('runTier survives a throwing page() and still returns completed:true with both checks evaluated', async () => {
    const check1 = { id: 'x1', plane: 'p1', severity: 'page', tier: 'cheap', hardDownCapable: true, timeoutMs: 50, probe: async () => ({ ok: false, evidence: 'HTTP 503' }) };
    const check2 = { id: 'x2', plane: 'p3', severity: 'page', tier: 'cheap', hardDownCapable: true, timeoutMs: 50, probe: async () => ({ ok: false, evidence: 'HTTP 500' }) };
    const page = () => { throw new Error('telegram down'); };
    const state = emptyState();
    // Pre-seed one fail each so this tick hits threshold=2 → page() IS called (and throws),
    // actually exercising runTier's per-check try/catch (post-FIX-2 there is no first-seen page).
    state.checks.x1 = { status: 'fail', consecutiveFails: 1, alerted: false, lastGood: null, lastChange: 900 };
    state.checks.x2 = { status: 'fail', consecutiveFails: 1, alerted: false, lastGood: null, lastChange: 900 };
    const r = await runTier([check1, check2], 'cheap', state, { now: () => 1000, threshold: 2, page, loadRunning: false });
    expect(r.completed).toBe(true);
    expect(state.checks.x1).toBeDefined();
    expect(state.checks.x2).toBeDefined();
  });
});
