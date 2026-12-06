// web/scripts/sentinel/index.mjs
import { loadConfig } from './config.mjs';
import { loadState, saveState } from './lib/state.mjs';
import { buildChecks } from './checks.mjs';
import { runTier } from './runner.mjs';
import { writeHeartbeat, pingDeadman } from './lib/heartbeat.mjs';
import { sendTelegram, formatIncident } from './lib/telegram.mjs';
import { onStart, onSuccessfulTick, shouldPageDegraded } from './lib/breaker.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// No-dep .env loader (mirrors playwright.config.ts:13-21). Nothing else injects the Sentinel's
// secrets (P1-1) — the hub does not read dotenv. Only sets vars not already present.
function loadEnvFile(path) {
  try {
    const raw = readFileSync(path, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/\s+#.*$/, '').trim(); // strip inline comment + trim: a trailing space would corrupt a token
    }
  } catch { /* rely on the real environment */ }
}

// Pure scheduler helper: which tiers are due given last-run times and now.
export function dueTiers(last, cadences, now) {
  const due = [];
  if (now - last.cheap >= cadences.cheapMs) due.push('cheap');
  if (now - last.telemetry >= cadences.telemetryMs) due.push('telemetry');
  if (now - last.expensive >= cadences.expensiveMs) due.push('expensive');
  return due;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function safeSave(p, s) { try { saveState(p, s); } catch (e) { console.error('[sentinel] saveState failed (continuing):', e.message || e); } }

async function main() {
  loadEnvFile(resolve(process.cwd(), 'scripts/sentinel/.env.sentinel')); // P1-1: nothing else injects secrets
  let cfg;
  try { cfg = loadConfig(); }
  catch (e) {
    const token = process.env.SENTINEL_TELEGRAM_TOKEN || process.env.YASAR_USTA_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ADMIN_CHAT_ID;
    if (token && chat) {
      try { await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: `⚠️ Bilinç Sentinel CONFIG ERROR — ${e.message}` }) }); } catch {}
    }
    console.error('sentinel config error:', e);
    process.exit(1);
  }
  if (!process.env.SENTINEL_WEB_TABLE || !process.env.SENTINEL_MOBILE_TABLE) console.warn('[sentinel] SENTINEL_WEB_TABLE/SENTINEL_MOBILE_TABLE not both set — table-divergence check is inactive (defaults to launchTable).');
  if (!process.env.SENTINEL_WEB_TOKEN) console.warn('[sentinel] SENTINEL_WEB_TOKEN not set — web-domain check greps the default shell token and may false-green on a broken-data deploy.');
  const state = loadState(cfg.paths.state);
  const checks = buildChecks(cfg);
  const page = (text) => sendTelegram(cfg.telegram, text);

  onStart(state);
  safeSave(cfg.paths.state, state);
  if (shouldPageDegraded(state, cfg.crashLimit)) {
    await page(formatIncident({ emoji: '⚠️', id: 'SENTINEL', plane: 'p1', what: `SENTINEL DEGRADED — ${state.crash.consecutiveCrashes} restarts with no successful tick`, since: state.crash.lastSuccessfulTick, fails: state.crash.consecutiveCrashes, next: 'check the sentinel host / logs' }));
  }

  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopping = true; });

  // P1-2: seed telemetry+expensive to "now" so the 180s Playwright journey does NOT fire on boot
  // (and thus not on every restart in a restart-loop). cheap stays 0 → first cheap tick runs at once.
  const last = { cheap: 0, telemetry: Date.now(), expensive: Date.now() };
  let triggerExpensive = false;

  while (!stopping) {
    const now = Date.now();
    const due = dueTiers(last, cfg.cadences, now);
    if (triggerExpensive) { if (!due.includes('expensive')) due.push('expensive'); triggerExpensive = false; } // always clear, even if expensive was already due

    for (const tier of due) {
      const res = await runTier(checks, tier, state, { now: () => Date.now(), threshold: cfg.failThreshold, page, loadRunning: cfg.catalogLoadRunning });
      last[tier] = Date.now();
      if (tier === 'cheap' && res.completed) {
        // HARD ORDER (spec §8.6): heartbeat + deadman ONLY after a fully-successful cheap tick.
        writeHeartbeat(cfg.paths.heartbeat);
        await pingDeadman(cfg.deadmanUrl);
        onSuccessfulTick(state, Date.now());
        // cheap red on p1/p3 → confirm via the expensive journey next loop (p4 pages come from the telemetry tier)
        if (res.pagePlanes.some((p) => ['p1', 'p3'].includes(p))) triggerExpensive = true;
      }
      safeSave(cfg.paths.state, state);
    }
    await sleep(5_000);
  }

  safeSave(cfg.paths.state, state);
  process.exit(0); // the ONLY sanctioned exit-0 path: operator /stop (SIGTERM/SIGINT)
}

// Any failure that escapes main is a crash → exit non-zero so the hub restarts + the breaker counts.
if (process.env.SENTINEL_NO_MAIN !== '1') {
  main().catch((e) => { console.error('sentinel fatal:', e); process.exit(1); });
  process.on('unhandledRejection', (e) => { console.error('unhandledRejection:', e); process.exit(1); });
  process.on('uncaughtException', (e) => { console.error('uncaughtException:', e); process.exit(1); });
}
