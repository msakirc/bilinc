// web/scripts/sentinel/lib/heartbeat.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function writeHeartbeat(path, now = () => Date.now() / 1000) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, String(Math.floor(now())));
}
export async function pingDeadman(url, { fetch = globalThis.fetch } = {}) {
  if (!url) return;
  try { await fetch(url, { method: 'GET' }); } catch { /* never throw */ }
}
