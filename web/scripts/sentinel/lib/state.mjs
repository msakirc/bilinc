// web/scripts/sentinel/lib/state.mjs
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';

export function blankCheckState() {
  return { status: 'unknown', consecutiveFails: 0, alerted: false, lastGood: null, lastChange: 0 };
}
export function emptyState() {
  return { checks: {}, crash: { consecutiveCrashes: 0, lastSuccessfulTick: null } };
}
export function loadState(path) {
  try {
    const s = JSON.parse(readFileSync(path, 'utf8'));
    if (!s.checks) s.checks = {};
    if (!s.crash) s.crash = { consecutiveCrashes: 0, lastSuccessfulTick: null };
    return s;
  } catch {
    return emptyState();
  }
}
export function saveState(path, state) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, path); // atomic on same volume
}
