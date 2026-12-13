import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // SST / OpenNext deploy artifacts — generated, not source. Flat config does
    // NOT read .gitignore, so a bare `eslint` (the `lint` script) would otherwise
    // scan ~11k noise files under these dirs and drown real findings.
    ".sst/**",
    ".open-next/**",
    ".vercel/**",
    // Infra-as-code: only type-resolvable after `sst install` generates the
    // .sst/platform types; skip in lint (still type-checked in a real SST env).
    "sst.config.ts",
  ]),
]);

export default eslintConfig;
