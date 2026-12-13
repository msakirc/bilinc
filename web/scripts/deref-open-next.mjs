// Dereference symlinks in the OpenNext server-function bundle so SST zips REAL
// files (not dead Windows symlinks) into the Lambda.
//
// Why: OpenNext's copyTracedFiles preserves traced-module symlinks as-is
// (@opennextjs/aws build/copyTracedFiles.js — symlinkSync, no config gate). On
// Windows those point at ABSOLUTE `C:\...\node_modules\...` targets, so they're
// dead in the Linux Lambda fs. The server Lambda then 500s at init ("Cannot find
// module 'require-in-the-middle-<hash>'" — Sentry's instrumentation hook).
// Materializing every symlink into a real copy makes the bundle self-contained.
//
// Scope: `.open-next/server-functions` only — the sole tree zipped into Lambda,
// and the only place a dead link crashes at runtime. Idempotent. Runs after
// `open-next build`, before SST zips (wired via `buildCommand` in sst.config.ts).
//
// DURABLE fix for the Windows deploy — no capability loss (Sentry stays), no CI
// dependency. See memory: opennext-windows-image-bug.
import { readdirSync, lstatSync, rmSync, cpSync, realpathSync } from "node:fs";
import path from "node:path";

const root = path.resolve(".open-next", "server-functions");
let replaced = 0;
let dangling = 0;

// Replace one symlink at `p` with a real copy of its resolved target.
function materialize(p) {
  let target;
  try {
    target = realpathSync(p); // resolves the full chain (symlink→symlink→abs path)
  } catch {
    // Unresolvable (dangling or a cycle → ELOOP). A dead link is worse than
    // nothing in the Lambda — drop it; the assert pass below is the real net.
    console.warn(`[deref-open-next] dangling/cyclic symlink removed: ${p}`);
    try { rmSync(p, { force: true }); } catch {}
    dangling++;
    return;
  }
  rmSync(p, { force: true });
  try {
    // dereference:true materializes any nested symlinks inside the target too.
    cpSync(target, p, { recursive: true, dereference: true });
  } catch (e) {
    // A nested dangling link inside the target trips {dereference:true}. Retry a
    // shallow-follow copy; if a nested link survives, the assert pass will catch
    // it and abort. If even the shallow copy fails, abort loudly now — a failed
    // deploy is strictly better than shipping the outage.
    console.warn(`[deref-open-next] deref copy failed for ${p} (${e.code || e.message}); retrying shallow`);
    try {
      cpSync(target, p, { recursive: true });
    } catch (e2) {
      console.error(`[deref-open-next] FATAL: cannot materialize ${p}: ${e2.message}`);
      process.exit(1);
    }
  }
  replaced++;
}

function walk(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    const p = path.join(dir, name);
    let st;
    try { st = lstatSync(p); } catch { continue; }
    if (st.isSymbolicLink()) {
      materialize(p); // materialized subtree is all-real → no need to recurse in
    } else if (st.isDirectory()) {
      walk(p);
    }
  }
}

// Safety net: nothing zipped into Lambda may remain a symlink. Guards against a
// future OpenNext/Next layout change silently reintroducing the outage.
function countSymlinks(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return 0; }
  let n = 0;
  for (const name of entries) {
    const p = path.join(dir, name);
    let st;
    try { st = lstatSync(p); } catch { continue; }
    if (st.isSymbolicLink()) {
      console.error(`[deref-open-next] RESIDUAL symlink: ${p}`);
      n++;
    } else if (st.isDirectory()) {
      n += countSymlinks(p);
    }
  }
  return n;
}

walk(root);
const residual = countSymlinks(root);
console.log(
  `[deref-open-next] materialized ${replaced} symlink(s)` +
    (dangling ? `, dropped ${dangling} dangling` : "") +
    ` under ${root}`,
);
if (residual > 0) {
  console.error(
    `[deref-open-next] FATAL: ${residual} symlink(s) remain under server-functions — ` +
      `the Lambda would crash at init. Aborting the deploy.`,
  );
  process.exit(1);
}
