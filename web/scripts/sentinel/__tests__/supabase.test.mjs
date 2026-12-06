// web/scripts/sentinel/__tests__/supabase.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { probeAnonRead, probeLoginSmoke } from '../probes/supabase.mjs';

describe('supabase probes', () => {
  it('anon read ok when rows return', async () => {
    const sb = { from: () => ({ select: () => ({ limit: async () => ({ data: [{ code: '34' }], error: null }) }) }) };
    const r = await probeAnonRead(sb);
    expect(r.ok).toBe(true);
  });
  it('anon read fails on a Postgrest error (e.g. RLS 401 regression)', async () => {
    const sb = { from: () => ({ select: () => ({ limit: async () => ({ data: null, error: { message: 'permission denied', code: '42501' } }) }) }) };
    const r = await probeAnonRead(sb);
    expect(r.ok).toBe(false);
    expect(r.evidence).toContain('42501');
  });
  it('login smoke ok when a session mints', async () => {
    const sb = { auth: { signInWithPassword: async () => ({ data: { session: { access_token: 't' } }, error: null }) } };
    const r = await probeLoginSmoke(sb, { email: 'a', password: 'b' });
    expect(r.ok).toBe(true);
  });
  it('login smoke fails when auth errors', async () => {
    const sb = { auth: { signInWithPassword: async () => ({ data: { session: null }, error: { message: 'invalid' } }) } };
    const r = await probeLoginSmoke(sb, { email: 'a', password: 'b' });
    expect(r.ok).toBe(false);
  });
});
