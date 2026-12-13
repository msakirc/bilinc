// web/scripts/sentinel/runner.mjs
import { withTimeout } from './lib/timeout.mjs';
import { blankCheckState } from './lib/state.mjs';
import { formatIncident } from './lib/telegram.mjs';

async function runProbe(fn, ms, label) {
  try { return await withTimeout(Promise.resolve().then(fn), ms, label); }
  catch (e) { return { ok: false, evidence: e.message || String(e) }; }
}

// Pure-ish: evaluates ONE check against its previous state. Returns { result, next, action }.
// action: 'none' | 'page' | 'recover'. Never throws (probe errors -> result.ok=false).
export async function evaluateCheck(check, prev, now, threshold) {
  const result = await runProbe(check.probe, check.timeoutMs, check.id);

  if (result.ok) {
    const next = { status: 'ok', consecutiveFails: 0, alerted: false, lastGood: now, lastChange: prev.status !== 'ok' ? now : prev.lastChange };
    return { result, next, action: prev.alerted ? 'recover' : 'none' };
  }

  const fails = prev.consecutiveFails + 1;
  const firstSeen = prev.status === 'unknown';
  // page only after N consecutive fails — no first-seen fast path (avoids false pages on boot/restart blips)
  let shouldPage = fails >= threshold;

  if (shouldPage && !firstSeen && check.confirm && fails === threshold) {
    const c = await runProbe(check.confirm, check.timeoutMs, `${check.id}:confirm`);
    shouldPage = !c.ok;
  }

  const willAlert = shouldPage && check.severity === 'page';
  const next = {
    status: 'fail', consecutiveFails: fails,
    alerted: prev.alerted || willAlert,
    lastGood: prev.lastGood,
    lastChange: prev.status !== 'fail' ? now : prev.lastChange,
  };
  const action = (willAlert && !prev.alerted) ? 'page' : 'none';
  return { result, next, action };
}

// Runs every check in a tier. Mutates `state.checks`. Calls page(text) for page/recover actions.
// Returns { completed:true, pagePlanes:[...] }. `completed` is the heartbeat gate -- it is only
// true if the whole tier ran without an unhandled throw (each probe is already timeout-bounded).
export async function runTier(checks, tier, state, { now, threshold, page, loadRunning }) {
  const pagePlanes = [];
  for (const check of checks) {
    if (check.tier !== tier) continue;
    if (check.gatedByLoad && loadRunning) continue;
    const prev = state.checks[check.id] || blankCheckState();
    try {
      const { next, action, result } = await evaluateCheck(check, prev, now(), threshold);
      state.checks[check.id] = next;
      if (action === 'page') {
        pagePlanes.push(check.plane);
        const r = await page(formatIncident({ emoji: '🔴', id: check.id, plane: check.plane, what: result.evidence || 'failed', evidence: result.evidence, since: next.lastGood, fails: next.consecutiveFails, next: hintFor(check.plane) }));
        if (r && r.sent === false && !r.dryRun) { state.checks[check.id] = { ...next, alerted: false }; }
      } else if (action === 'recover') {
        await page(formatIncident({ emoji: '🟢', id: check.id, plane: check.plane, what: 'resolved', since: next.lastGood, fails: 0 }));
      } else if (!result.ok && check.severity === 'warn') {
        console.warn(`[warn] ${check.id}: ${result.evidence}`);
      }
    } catch (e) {
      console.error(`[sentinel] check ${check.id} threw: ${e.message || e}`);
    }
  }
  return { completed: true, pagePlanes };
}

function hintFor(plane) {
  return {
    p1: 'check CloudFront origin + SST Lambda logs',
    p2: 'open the failing Playwright step / trace',
    p3: 'check search-proxy Lambda + Supabase RLS + Cognito pool',
    p4: 'open the Sentry issue',
    p5: 'verify the serving table + cutover (SENTINEL_LAUNCH_TABLE)',
    p6: 'renew cert / check Supabase pause / store listing',
  }[plane] || '';
}
