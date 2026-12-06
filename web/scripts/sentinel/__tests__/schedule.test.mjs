process.env.SENTINEL_NO_MAIN = '1';
import { describe, it, expect } from 'vitest';
import { dueTiers } from '../index.mjs';

describe('dueTiers', () => {
  it('returns cheap when its interval elapsed', () => {
    const last = { cheap: 0, telemetry: 0, expensive: 0 };
    const due = dueTiers(last, { cheapMs: 100, telemetryMs: 1000, expensiveMs: 5000 }, 150);
    expect(due).toContain('cheap');
    expect(due).not.toContain('expensive');
  });
  it('returns nothing before any interval elapses', () => {
    const last = { cheap: 100, telemetry: 100, expensive: 100 };
    expect(dueTiers(last, { cheapMs: 100, telemetryMs: 1000, expensiveMs: 5000 }, 150)).toEqual([]);
  });
  it('does not fire the expensive journey on the first tick (seeded to now) — P1-2', () => {
    const now = 1_000_000;
    const last = { cheap: 0, telemetry: now, expensive: now };
    expect(dueTiers(last, { cheapMs: 100, telemetryMs: 300, expensiveMs: 1500 }, now + 150)).toEqual(['cheap']);
  });
});
