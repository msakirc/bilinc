// web/scripts/sentinel/__tests__/state.test.mjs
import { describe, it, expect, beforeEach } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { loadState, saveState, blankCheckState, emptyState } from '../lib/state.mjs';

const p = join(tmpdir(), `sentinel-state-${process.pid}.json`);
beforeEach(() => { try { rmSync(p); } catch {} });

describe('state', () => {
  it('returns an empty state when the file is missing', () => {
    const s = loadState(p);
    expect(s).toEqual(emptyState());
    expect(s.crash.consecutiveCrashes).toBe(0);
  });
  it('round-trips atomically', () => {
    const s = emptyState();
    s.checks.web = { ...blankCheckState(), status: 'ok', lastGood: 123 };
    saveState(p, s);
    expect(loadState(p).checks.web.status).toBe('ok');
  });
  it('blankCheckState starts unknown', () => {
    expect(blankCheckState().status).toBe('unknown');
  });
});
