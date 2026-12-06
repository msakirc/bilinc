// Advisory: new unresolved FATAL issues in the last hour. BLIND SPOT: if the DSN's free-tier
// event quota is exhausted no events arrive and this reads falsely green — never a sole pager.
export async function probeSentryFatals(cfg, project, { fetch = globalThis.fetch } = {}) {
  if (!cfg.token) return { ok: true, evidence: 'sentry token not configured (skip)' };
  const host = cfg.apiHost || 'https://de.sentry.io'; // EU-region org; verify against the real token before trusting p4
  const url = `${host}/api/0/projects/${cfg.org}/${project}/issues/?query=${encodeURIComponent('is:unresolved level:fatal')}&statsPeriod=1h`;
  try {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${cfg.token}` } });
    if (!r.ok) return { ok: false, evidence: `sentry API HTTP ${r.status}` };
    const issues = await r.json();
    if (!Array.isArray(issues) || issues.length === 0) return { ok: true, evidence: `${project}: 0 new fatals` };
    const top = issues[0];
    return { ok: false, evidence: `${project}: fatal "${top.title}" (${issues.length} issue(s))` };
  } catch (e) { return { ok: false, evidence: `sentry ${project}: ${e.message || e}` }; }
}
