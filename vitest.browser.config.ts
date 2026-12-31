import { defineConfig } from 'vitest/config'

/** `pnpm run test:browser` — the built app (.output/public) in headless Chromium */
export default defineConfig({
  test: {
    include: ['tests/browser/**/*.test.ts'],
    testTimeout: 45_000,
    maxConcurrency: 4
  }
})
