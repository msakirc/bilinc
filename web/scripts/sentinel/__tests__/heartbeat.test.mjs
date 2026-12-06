// web/scripts/sentinel/__tests__/heartbeat.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, rmSync } from 'node:fs';
import { writeHeartbeat, pingDeadman } from '../lib/heartbeat.mjs';

describe('heartbeat', () => {
  it('writes a unix timestamp to its own file', () => {
    const p = join(tmpdir(), `hb-${process.pid}`);
    try { rmSync(p); } catch {}
    writeHeartbeat(p, () => 1700);
    expect(readFileSync(p, 'utf8')).toBe('1700');
  });
  it('pings the deadman url and never throws', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    await pingDeadman('https://hc/x', { fetch });
    expect(fetch).toHaveBeenCalledWith('https://hc/x', expect.any(Object));
  });
  it('swallows deadman errors', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('net'));
    await expect(pingDeadman('https://hc/x', { fetch })).resolves.toBeUndefined();
  });
  it('no-ops when deadman url empty', async () => {
    const fetch = vi.fn();
    await pingDeadman('', { fetch });
    expect(fetch).not.toHaveBeenCalled();
  });
});
