module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  // The push-notify Edge Function's pure logic lives outside rootDir
  // (supabase/functions/push-notify/logic.ts) so it deploys as one unit with the
  // Deno handler, but is unit-tested here. babel-jest transforms it and injects
  // @babel/runtime helper imports; those resolve from mobile/node_modules only if
  // it's on the module search path. Additive — does not affect in-tree resolution.
  modulePaths: ['<rootDir>/node_modules'],
  // jest-expo workers carry a large RN module graph; the default (cores-1)
  // over-subscribes and thrashes memory, so a screen suite that runs in ~2s
  // alone can blow past the timeout under full parallel load (proven: serial =
  // 385/385 green). Cap concurrency to the jest CI-standard 50% — the
  // root-cause fix, not a raised timeout. On typical 2–4 core CI this is 1–2
  // workers; locally it halves the memory pressure.
  maxWorkers: '50%',
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|@supabase/.*))',
  ],
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    'app/**/*.{ts,tsx}',
    '!**/*.d.ts',
    '!**/__tests__/**',
  ],
  // ratchet floor — raise as more screens get tested
  // Set ~5 points below actuals measured 2026-06-15:
  //   statements 33%, branches 34%, functions 26%, lines 33%
  coverageThreshold: {
    global: { branches: 29, functions: 21, lines: 28, statements: 28 },
    './src/config/legal.ts': { branches: 100, functions: 100, lines: 100, statements: 100 },
    './src/store/auth.ts': { branches: 100, functions: 100, lines: 100, statements: 100 },
  },
};
