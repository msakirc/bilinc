// web/scripts/sentinel/__tests__/runner.test.mjs
import { describe, it, expect } from 'vitest';
import { evaluateCheck } from '../runner.mjs';
import { blankCheckState } from '../lib/state.mjs';

const okProbe = { id: 'x', plane: 'p3', severity: 'page', hardDownCapable: true, timeoutMs: 100, probe: async () => ({ ok: true }) };
const failAvail = { ...okProbe, probe: async () => ({ ok: false, evidence: 'HTTP 503' }) };
const failContent = { ...okProbe, hardDownCapable: false, probe: async () => ({ ok: false, evidence: '0 rows' }) };

describe('evaluateCheck', () => {
  it('cold-start availability failure does NOT page on first tick (no first-seen fast path)', async () => {
    const { action: a1, next: next1 } = await evaluateCheck(failAvail, blankCheckState(), 1000, 2);
    expect(a1).toBe('none');
    // second consecutive fail → pages
    const { action: a2 } = await evaluateCheck(failAvail, next1, 1100, 2);
    expect(a2).toBe('page');
  });
  it('cold-start content failure does NOT page (needs baseline)', async () => {
    const { action } = await evaluateCheck(failContent, blankCheckState(), 1000, 2);
    expect(action).toBe('none');
  });
  it('content failure pages after threshold consecutive fails', async () => {
    let st = { ...blankCheckState(), status: 'ok', lastGood: 1 };
    let r1 = await evaluateCheck(failContent, st, 1000, 2); // fail 1
    expect(r1.action).toBe('none');
    let r2 = await evaluateCheck(failContent, r1.next, 1100, 2); // fail 2 -> page
    expect(r2.action).toBe('page');
  });
  it('does not double-page while already alerted', async () => {
    let st = { ...blankCheckState(), status: 'fail', consecutiveFails: 5, alerted: true };
    const { action } = await evaluateCheck(failAvail, st, 1200, 2);
    expect(action).toBe('none');
  });
  it('recovers (edge) when a previously-alerted check goes green', async () => {
    let st = { ...blankCheckState(), status: 'fail', consecutiveFails: 3, alerted: true };
    const { action, next } = await evaluateCheck(okProbe, st, 1300, 2);
    expect(action).toBe('recover');
    expect(next.alerted).toBe(false);
  });
  it('a thrown probe is treated as a failure, not an exception', async () => {
    const thrower = { ...okProbe, probe: async () => { throw new Error('boom'); } };
    const { result } = await evaluateCheck(thrower, blankCheckState(), 1400, 2);
    expect(result.ok).toBe(false);
    expect(result.evidence).toContain('boom');
  });
});
