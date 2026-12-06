#!/usr/bin/env node
// Run a command in DEMO mode: `node scripts/with-demo-env.mjs <cmd> [args...]`
//   e.g. node scripts/with-demo-env.mjs next build
//        node scripts/with-demo-env.mjs next start
//
// Sets NEXT_PUBLIC_DEMO_MODE=1 and BLANKS every real-backend variable. Next.js
// loads .env.local but never overrides a variable that is already defined in the
// process env, so blanking here guarantees no Supabase/AWS/Sentry/R2 value from a
// developer's .env.local is inlined into the demo bundle or server.
import { spawn } from "node:child_process";

const BLANK = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_COGNITO_IDENTITY_POOL_ID",
  "NEXT_PUBLIC_SEARCH_URL",
  "NEXT_PUBLIC_DYNAMODB_TABLE",
  "NEXT_PUBLIC_SENTRY_DSN",
  "SENTRY_AUTH_TOKEN",
  "SENTRY_ORG",
  "SENTRY_PROJECT",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
  "R2_PUBLIC_BASE",
  "R2_CF_API_TOKEN",
];

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  console.error("usage: node scripts/with-demo-env.mjs <command> [args...]");
  process.exit(2);
}

const env = { ...process.env, NEXT_PUBLIC_DEMO_MODE: "1" };
for (const k of BLANK) env[k] = "";

const child = spawn(cmd, args, { stdio: "inherit", env, shell: process.platform === "win32" });
child.on("exit", (code) => process.exit(code ?? 1));
