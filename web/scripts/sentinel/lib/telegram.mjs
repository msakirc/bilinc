// web/scripts/sentinel/lib/telegram.mjs
export function formatIncident({ emoji, id, plane, what, evidence, since, fails, context, next }) {
  const iso = since ? new Date(since).toISOString() : 'n/a';
  return [
    `${emoji} Bilinç · ${id} (${plane})`,
    `what:     ${what}`,
    evidence ? `evidence: ${evidence}` : null,
    `since:    last-good ${iso} · failed ${fails} consecutive ticks`,
    context ? `context:  ${context}` : null,
    next ? `next:     ${next}` : null,
  ].filter(Boolean).join('\n');
}

export async function sendTelegram(cfg, text, { fetch = globalThis.fetch } = {}) {
  if (cfg.dryRun) { console.log('[telegram dry-run]\n' + text); return { sent: false, dryRun: true }; }
  // A notification failure must NEVER escape — otherwise a transient network error while PAGING
  // crashes the tick → hub restart-loop exactly when an incident is firing (P1-3).
  try {
    const resp = await fetch(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: cfg.chatId, text }),
    });
    return { sent: resp.ok, ok: resp.ok };
  } catch (e) {
    console.error('telegram send failed (non-fatal):', e.message || e);
    return { sent: false };
  }
}
