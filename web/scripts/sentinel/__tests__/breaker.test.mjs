// web/scripts/sentinel/__tests__/breaker.test.mjs
import { describe, it, expect } from 'vitest';
import { onStart, onSuccessfulTick, shouldPageDegraded } from '../lib/breaker.mjs';
import { emptyState } from '../lib/state.mjs';

describe('restart-loop breaker', () => {
  it('increments crashes on each start and pages degraded past the limit', () => {
    const s = emptyState();
    onStart(s); onStart(s); onStart(s);
    expect(s.crash.consecutiveCrashes).toBe(3);
    expect(shouldPageDegraded(s, 3)).toBe(true);
  });
  it('a successful tick resets the counter', () => {
    const s = emptyState();
    onStart(s); onStart(s);
    onSuccessfulTick(s, 500);
    expect(s.crash.consecutiveCrashes).toBe(0);
    expect(s.crash.lastSuccessfulTick).toBe(500);
    expect(shouldPageDegraded(s, 3)).toBe(false);
  });
});
