import { spawn as nodeSpawn } from 'node:child_process';

const FORBIDDEN = /\.(authed|admin|write)\.spec\.ts$/;
export function assertNoWriteSpecs(specs) {
  const bad = specs.filter((s) => FORBIDDEN.test(s));
  if (bad.length) throw new Error(`prod-safety: refusing write/authed/admin specs: ${bad.join(', ')}`);
}

function defaultSpawn(cmd, args, opts) {
  return new Promise((resolve) => {
    const p = nodeSpawn(cmd, args, opts);
    let stderr = '';
    p.stderr.on('data', (d) => { stderr += d.toString().slice(0, 4000); });
    p.on('close', (code) => resolve({ code, stderr }));
    p.on('error', (e) => resolve({ code: 1, stderr: String(e) }));
  });
}

// Runs ONLY the guest project against prod, read-only, fail-fast. E2E_ALLOW_WRITE is never set.
export async function runJourney({ baseUrl, specs }, { spawn = defaultSpawn } = {}) {
  assertNoWriteSpecs(specs);
  const args = ['playwright', 'test', '--project=guest', '--retries=0', '--timeout=30000', ...specs];
  const env = { ...process.env, E2E_BASE_URL: baseUrl };
  delete env.E2E_ALLOW_WRITE;
  try {
    // 170s < the check's 180s withTimeout — the child is killed before the outer timeout abandons it,
    // preventing zombie playwright processes if the child hangs.
    const { code, stderr } = await spawn('npx', args, { cwd: process.cwd(), env, timeout: 170000, killSignal: 'SIGKILL' });
    return code === 0 ? { ok: true, evidence: `journey passed (${specs.length} specs)` } : { ok: false, evidence: `journey exit ${code}: ${stderr.split('\n').slice(-3).join(' ')}` };
  } catch (e) { return { ok: false, evidence: `journey spawn: ${e.message || e}` }; }
}
