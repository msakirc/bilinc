import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

// Two tiers, split by extension so each gets the right environment:
//   *.test.ts  -> node    (pure-logic / server handlers, fast, no DOM)
//   *.test.tsx -> jsdom   (React components + hooks, via @testing-library/react)
// Playwright still owns *.spec.ts under e2e/ (integration/E2E).
const alias = { "@": resolve(__dirname, "src") };

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "node",
          include: ["src/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        resolve: { alias },
        test: {
          name: "dom",
          include: ["src/**/*.test.tsx"],
          environment: "jsdom",
          globals: true,
          setupFiles: ["./src/test/setup-dom.ts"],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "sentinel",
          include: ["scripts/sentinel/**/*.test.mjs"],
          environment: "node",
          env: { SENTINEL_NO_MAIN: "1" },
        },
      },
    ],
  },
});
