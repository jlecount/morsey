import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize } from 'node:path'
import { chromium, firefox, type Browser, type BrowserContextOptions, type Page } from 'playwright-core'

/** The production build, served the way GitHub Pages serves it, in a headless browser. */

export const FIREFOX = process.env.BROWSER === 'firefox'

const ROOT = join(__dirname, '../../.output/public')
const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wav': 'audio/wav',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain', '.xml': 'text/xml'
}

let server: Server
let browser: Browser
let base = ''

export async function startSite() {
  if (!existsSync(join(ROOT, 'index.html'))) {
    throw new Error('No build in .output/public. Run `pnpm run generate` first.')
  }
  server = createServer((req, res) => {
    let file = normalize(join(ROOT, decodeURIComponent(new URL(req.url!, 'http://x').pathname)))
    if (file.startsWith(ROOT) && existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!file.startsWith(ROOT) || !existsSync(file)) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  // sound without a click first, and a pretend input instead of a permission
  // prompt (the decode page listens on arrival)
  browser = FIREFOX
    ? await firefox.launch({
        firefoxUserPrefs: { 'media.autoplay.default': 0, 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true }
      })
    : await chromium.launch({
        args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
      })
}

export async function stopSite() {
  await browser?.close()
  server?.close()
}

/**
 * Open a page as a visitor with their own empty storage. `problems()` is
 * everything the page has logged as an error, thrown, or failed to load. A
 * crash while a page starts is none of those: Nuxt catches it without a word
 * and swaps in its "500" page, so that is asked for separately.
 */
export async function visit(
  path: string, stored: Record<string, unknown> = {}, options: BrowserContextOptions = {}
): Promise<{ page: Page, problems: () => Promise<string[]> }> {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 }, ...options })
  context.setDefaultTimeout(10_000)
  // only our own build is under test: the analytics script becomes an empty one
  await context.route(url => url.origin !== base, route => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await context.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(value))
    }
  }, stored)
  const page = await context.newPage()
  const seen: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') seen.push(m.text()) })
  page.on('pageerror', e => seen.push(`uncaught: ${e.message}`))
  page.on('response', (r) => { if (r.status() >= 400) seen.push(`${r.status()} ${r.url()}`) })
  await page.goto(base + path)
  // the app has taken over the prerendered HTML and restored saved state
  await page.waitForFunction(() => {
    const nuxt = (window as any).useNuxtApp?.()
    return nuxt && !nuxt.isHydrating
  })
  const problems = async () => {
    const crash = await page.evaluate(() => (window as any).useNuxtApp().payload.error?.message)
    return crash ? [...seen, `error page: ${crash}`] : seen
  }
  return { page, problems }
}

/** What the app has saved in this visitor's browser */
export function saved(page: Page, key: string): Promise<any> {
  return page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? 'null'), key)
}
