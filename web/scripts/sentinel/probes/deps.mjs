// web/scripts/sentinel/probes/deps.mjs
import { connect } from 'node:tls';

export function getCert(hostname, port = 443) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: hostname, port, servername: hostname, timeout: 10_000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      cert && cert.valid_to ? resolve({ validTo: cert.valid_to }) : reject(new Error('no cert'));
    });
    socket.on('error', reject);
    socket.on('timeout', () => { socket.destroy(); reject(new Error('tls timeout')); });
  });
}

export async function probeCertDays(hostname, warnDays, { getCert: gc = getCert, now = () => Date.now() } = {}) {
  try {
    const { validTo } = await gc(hostname);
    const days = Math.floor((Date.parse(validTo) - now()) / 86_400_000);
    return days > warnDays ? { ok: true, evidence: `cert ${days} days left` } : { ok: false, evidence: `cert expires in ${days} day(s)` };
  } catch (e) { return { ok: false, evidence: `cert ${hostname}: ${e.message || e}` }; }
}

// store takedowns often still 200 a "not available" page → assert the listing title is present
// AND no known takedown phrase. Returns ok:true (skip) when url not configured.
const TAKEDOWN_PHRASES = ['mevcut değil', 'not available', 'item not found', 'is currently not available'];
export async function probeStoreListing(url, mustContain, { fetch = globalThis.fetch } = {}) {
  if (!url) return { ok: true, evidence: 'store url not configured' };
  try {
    const r = await fetch(url, { method: 'GET' });
    if (!r.ok) return { ok: false, evidence: `store HTTP ${r.status}` };
    const body = (await r.text()).toLowerCase();
    if (TAKEDOWN_PHRASES.some((p) => body.includes(p))) return { ok: false, evidence: 'store shows a takedown/unavailable page' };
    const present = mustContain.some((t) => body.includes(t.toLowerCase()));
    return present ? { ok: true, evidence: 'store listing live' } : { ok: false, evidence: 'store 200 but title text missing' };
  } catch (e) { return { ok: false, evidence: `store ${url}: ${e.message || e}` }; }
}
