// web/scripts/sentinel/probes/web.mjs
export async function probeWeb(baseUrl, liveToken, { fetch = globalThis.fetch } = {}) {
  const url = baseUrl + (baseUrl.includes('?') ? '&' : '?') + `cb=${Math.floor(Date.now() / 60000)}`; // cache-bust per minute
  try {
    const r = await fetch(url, { method: 'GET', redirect: 'follow' });
    if (!r.ok) return { ok: false, evidence: `HTTP ${r.status} on ${baseUrl}` };
    const body = await r.text();
    if (!body.includes(liveToken)) return { ok: false, evidence: `200 but live-data token missing on ${baseUrl}` };
    return { ok: true, evidence: `200 + token on ${baseUrl}` };
  } catch (e) { return { ok: false, evidence: `fetch ${baseUrl}: ${e.message || e}` }; }
}
