import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // the browser suite needs a build: vitest.browser.config.ts
    exclude: ['node_modules/**', 'tests/browser/**']
  },
  resolve: {
    alias: {
      '~': fileURLToPath(new URL('./app', import.meta.url))
    }
  }
})
