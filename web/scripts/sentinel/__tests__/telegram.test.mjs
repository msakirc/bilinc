// web/scripts/sentinel/__tests__/telegram.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { formatIncident, sendTelegram } from '../lib/telegram.mjs';

describe('telegram', () => {
  it('formats a paging incident', () => {
    const msg = formatIncident({
      emoji: '🔴', id: 'search', plane: 'p3', what: 'op:search → 503',
      evidence: 'HTTP 503', since: 1000, fails: 2, context: 'deploy abc',
    });
    expect(msg).toContain('🔴 Bilinç · search (p3)');
    expect(msg).toContain('op:search → 503');
    expect(msg).toContain('failed 2');
  });
  it('dry-run does not fetch', async () => {
    const fetch = vi.fn();
    const r = await sendTelegram({ dryRun: true, token: '', chatId: '' }, 'hi', { fetch });
    expect(fetch).not.toHaveBeenCalled();
    expect(r.sent).toBe(false);
  });
  it('posts to the bot API when configured', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    await sendTelegram({ dryRun: false, token: 'T', chatId: '9' }, 'hi', { fetch });
    expect(fetch).toHaveBeenCalledWith(
      'https://api.telegram.org/botT/sendMessage',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
