import { defineConfig } from 'vitest/config'

/**
 * `pnpm run test:browser` — the built app (.output/public) in headless
 * Chromium, and its main paths in Firefox too.
 */
const common = { testTimeout: 45_000, hookTimeout: 30_000, maxConcurrency: 4 }

export default defineConfig({
  test: {
    projects: [
      { test: { ...common, name: 'chromium', include: ['tests/browser/**/*.test.ts'] } },
      { test: { ...common, name: 'firefox', include: ['tests/browser/app.test.ts', 'tests/browser/storage.test.ts'], env: { BROWSER: 'firefox' } } }
    ]
  }
})
