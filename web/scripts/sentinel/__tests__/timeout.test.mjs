// web/scripts/sentinel/__tests__/timeout.test.mjs
import { describe, it, expect } from 'vitest';
import { withTimeout } from '../lib/timeout.mjs';

describe('withTimeout', () => {
  it('resolves when the inner promise wins', async () => {
    await expect(withTimeout(Promise.resolve('x'), 50, 'p')).resolves.toBe('x');
  });
  it('rejects with a labeled timeout when it loses', async () => {
    const slow = new Promise((r) => setTimeout(() => r('late'), 100));
    await expect(withTimeout(slow, 10, 'slowProbe')).rejects.toThrow(/timeout after 10ms: slowProbe/);
  });
});
